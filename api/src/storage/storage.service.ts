import { BadRequestException, Injectable } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListBucketsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  UPLOAD_CONTENT_TYPES,
  UPLOAD_MAX_BYTES,
  describeFileSize,
  isUploadContentType,
} from '@sua/shared';
import { AppConfigService } from '../config/app-config.service';

export interface SignedUrl {
  url: string;
  key: string;
  expiresIn: number;
}

export interface SignedUpload extends SignedUrl {
  /**
   * The type that was SIGNED, normalised. The client must send exactly this
   * string as the PUT's `content-type` header or the signature will not match —
   * so it is returned rather than left for the caller to reconstruct, which is
   * how a casing or whitespace difference would turn into a 403 on a tutor's
   * phone.
   */
  contentType: string;
  /**
   * The byte count that was SIGNED, as `content-length`. The PUT must carry
   * exactly this many bytes; the HTTP stack sets the header from the file, so a
   * client that measured the file it then sends always matches.
   */
  sizeBytes: number;
}

/**
 * S3-compatible object storage (Cloudflare R2 / Backblaze B2 / MinIO). Buckets
 * are private; access is granted only via short-lived presigned URLs. KYC
 * documents are encrypted by `DocumentFilesService` before they are stored here,
 * and reach an admin only through the API.
 */
@Injectable()
export class StorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly ttl: number;

  constructor(config: AppConfigService) {
    this.bucket = config.env.STORAGE_BUCKET;
    this.ttl = config.env.STORAGE_SIGNED_URL_TTL_SECONDS;
    this.s3 = new S3Client({
      region: config.env.STORAGE_REGION,
      endpoint: config.env.STORAGE_ENDPOINT,
      forcePathStyle: config.env.STORAGE_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: config.env.STORAGE_ACCESS_KEY,
        secretAccessKey: config.env.STORAGE_SECRET_KEY,
      },
      // Checksums only where an operation requires one. The SDK's default
      // (WHEN_SUPPORTED) computes a CRC32 of the request body at SIGNING time,
      // and a presigned PUT has no body then — so every upload URL carried
      // `x-amz-checksum-crc32=AAAAAA==`, the checksum of an EMPTY file, signed
      // into the URL. A store that validates it rejects every real upload (the
      // bytes never hash to that), and Cloudflare R2 is reported to refuse the
      // parameter outright. PutObject does not require a checksum, so this
      // drops both params while leaving `content-type` signed (see
      // getSignedUploadUrl). The response side follows suit so a GET is never
      // failed over a checksum the store did not send.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  get client(): S3Client {
    return this.s3;
  }

  get bucketName(): string {
    return this.bucket;
  }

  /**
   * Mint a presigned PUT, with the content type SIGNED into it.
   *
   * `signableHeaders` is the whole point and is not optional tuning. Passing
   * `ContentType` to `PutObjectCommand` alone does NOTHING on a presigned URL:
   * the presigner drops it, `X-Amz-SignedHeaders` reads `host`, and the
   * signature is byte-identical with or without a type — so a client could ask
   * us for an `image/jpeg` URL and then PUT `text/html` to it. That is stored
   * XSS against the admins who review KYC documents, and it is exactly what
   * this repo shipped before this line existed.
   *
   * With `content-type` in the signed set, the type is part of the canonical
   * request, so a server recomputing the signature gets a different value for
   * any other type and refuses the PUT. Unlike the `response-content-type`
   * override below, this needs no cooperation from the provider beyond
   * verifying SigV4 correctly: a store that ignored a signed header would be
   * accepting forged signatures generally.
   *
   * The cost is that the client must send the EXACT bytes we signed — hence
   * the normalisation here and the `contentType` on the way back out. Verified
   * against the native upload paths: expo-file-system builds the BINARY_CONTENT
   * body with a null media type on Android (so OkHttp's BridgeInterceptor
   * leaves our header alone) and only overrides Content-Type for multipart on
   * iOS, so both forward it verbatim.
   */
  async getSignedUploadUrl(key: string, contentType: string, sizeBytes: number): Promise<SignedUpload> {
    // Normalised here rather than at the DTO because this is where it is signed:
    // whatever string reaches `getSignedUrl` is the one the client has to echo.
    const type = contentType.trim().toLowerCase();
    // The DTO validates too, but the gate belongs with the signing — a future
    // caller that skips the controller must not be able to sign `text/html`.
    if (!isUploadContentType(type)) {
      throw new BadRequestException(
        `Sua does not accept ${contentType} uploads. Allowed: ${UPLOAD_CONTENT_TYPES.join(', ')}.`,
      );
    }
    // The size limit, and it is signed for the same reason the type is: unsigned,
    // a link minted for a 200 KB photo would accept a 2 GB PUT and storage would
    // bill Sua for it. Signed, the store recomputes the signature from the
    // Content-Length actually on the wire, so any other size is a 403 — and the
    // HTTP stack sets that header from the real file, so a client cannot claim
    // one size and send another.
    //
    // What signs it is `ContentLength` on the command: unlike `content-type`, the
    // presigner treats `content-length` as signable by default, so the header is
    // in the signature whenever the command carries a length (checked: removing
    // `ContentLength` fails the signing spec; removing it from `signableHeaders`
    // does not). It is listed in `signableHeaders` as well so that stays true even
    // if a future SDK starts hoisting or skipping it by default.
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
      throw new BadRequestException('An upload needs the size of the file, in bytes.');
    }
    if (sizeBytes > UPLOAD_MAX_BYTES) {
      throw new BadRequestException(
        `This file is ${describeFileSize(sizeBytes)}; the limit is ${describeFileSize(UPLOAD_MAX_BYTES)}.`,
      );
    }
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: type,
      ContentLength: sizeBytes,
    });
    const url = await getSignedUrl(this.s3, command, {
      expiresIn: this.ttl,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return { url, key, contentType: type, sizeBytes, expiresIn: this.ttl };
  }

  /**
   * `contentType` ASKS for the type the object is served as, via the S3
   * `response-content-type` override. Defence in depth, not the defence:
   *
   *  - the real guarantee is at the entrance. Every presigned PUT declares a
   *    type from `UPLOAD_CONTENT_TYPES` and `getSignedUploadUrl` signs it into
   *    the URL, so the STORED type is already one we allowlisted — raster
   *    images, PDF or octet-stream, never `image/svg+xml`, never `text/html`;
   *  - this override is advisory. It is honoured by S3 and MinIO, but some
   *    S3-compatible stores reportedly ignore `response-*` parameters on
   *    presigned GETs (Cloudflare R2 among them). A URL carrying them still
   *    validates either way, because they are part of the canonical query
   *    string both the signer and the verifier compute — so a store that
   *    ignores them fails silently, serving the stored type instead.
   *
   * Which is why the allowlist is the load-bearing control and this is the belt
   * to its braces. Callers that know the type should still pass it.
   */
  async getSignedDownloadUrl(key: string, contentType?: string): Promise<SignedUrl> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ...(contentType
        ? { ResponseContentType: contentType, ResponseContentDisposition: 'inline' }
        : {}),
    });
    const url = await getSignedUrl(this.s3, command, { expiresIn: this.ttl });
    return { url, key, expiresIn: this.ttl };
  }

  /**
   * Store bytes the API itself holds — an encrypted KYC document. Unlike a
   * presigned upload nothing here is signed for a client, so the type is only a
   * label; encrypted files are stored as `application/octet-stream`, which no
   * browser renders.
   */
  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
      }),
    );
  }

  /** Read a whole object into memory (KYC documents are capped at `UPLOAD_MAX_BYTES`). */
  async getObject(key: string): Promise<{ body: Buffer; contentType: string | null }> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!res.Body) throw new Error(`Object ${key} has no body`);
    const bytes = await res.Body.transformToByteArray();
    return { body: Buffer.from(bytes), contentType: res.ContentType ?? null };
  }

  /** Permanently delete an object (Act 843 erasure of KYC documents). Best-effort. */
  async deleteObject(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** Connectivity probe for readiness — a service-level HTTP response counts as up. */
  async ping(): Promise<boolean> {
    try {
      await this.s3.send(new ListBucketsCommand({}));
      return true;
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata
        ?.httpStatusCode;
      if (status) {
        return true; // endpoint responded (e.g. 403) — reachable
      }
      throw err;
    }
  }
}
