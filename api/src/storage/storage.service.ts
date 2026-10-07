import { Injectable } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListBucketsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppConfigService } from '../config/app-config.service';

export interface SignedUrl {
  url: string;
  key: string;
  expiresIn: number;
}

/**
 * S3-compatible object storage (Cloudflare R2 / Backblaze B2 / MinIO). Buckets
 * are private; access is granted only via short-lived presigned URLs. KYC
 * documents stored here are additionally access-controlled at the application
 * layer in later phases.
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
    });
  }

  get client(): S3Client {
    return this.s3;
  }

  get bucketName(): string {
    return this.bucket;
  }

  async getSignedUploadUrl(key: string, contentType?: string): Promise<SignedUrl> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    const url = await getSignedUrl(this.s3, command, { expiresIn: this.ttl });
    return { url, key, expiresIn: this.ttl };
  }

  /**
   * `contentType` pins the type the object is SERVED as, regardless of what was
   * stored. Object storage records whatever content type the uploader declared
   * when the PUT was signed, which is client-controlled; a profile photo passes
   * a type we validated against an allowlist on the way in, so a file uploaded
   * as `image/svg+xml` can never come back as a script-bearing document.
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
