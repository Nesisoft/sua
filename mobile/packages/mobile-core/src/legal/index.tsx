import { Fragment } from 'react';
import { Text, View } from 'react-native';
import type { PolicyType } from '@sua/shared';
import { ApiError } from '../api/errors';
import { useAppKind } from '../provider';
import { usePolicy } from '../query/hooks';
import { AlertNote, Button, Card, ListRow, Loading, SectionTitle } from '../ui';
import { colors, fonts } from '../theme';

/**
 * The legal documents, readable inside the app.
 *
 * Act 843 consent recorded against a document the user cannot read is not
 * informed consent, and both app stores reject an "I agree to the Terms" flow
 * with no way to view them. The text is served by the API, so it stays in step
 * with the version stamped on the consent record — it is not baked into the
 * bundle where it would drift at the next release.
 */

/** Inline **bold** only — the rest is plain text. */
function inlineBold(text: string, keyBase: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <Text key={`${keyBase}-${i}`} style={{ fontFamily: fonts.semibold }}>
        {part.slice(2, -2)}
      </Text>
    ) : (
      <Fragment key={`${keyBase}-${i}`}>{part}</Fragment>
    ),
  );
}

/**
 * Renders the subset the policies use. Tables become stacked label/value rows —
 * a real table is unreadable on a phone, and these are all two-column
 * "what / why" tables where stacking loses nothing.
 */
function PolicyBody({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  const out: React.ReactNode[] = [];
  let i = 0;
  let headers: string[] = [];

  const cells = (row: string) =>
    row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

  while (i < lines.length) {
    const line = lines[i];
    const key = `l${i}`;

    if (!line.trim()) {
      i++;
      continue;
    }

    // table row
    if (line.trimStart().startsWith('|')) {
      if (/^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line)) {
        i++; // separator
        continue;
      }
      const row = cells(line);
      const isHeader = headers.length === 0;
      if (isHeader) {
        headers = row;
        i++;
        continue;
      }
      out.push(
        <View key={key} style={{ gap: 2, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Text style={{ fontFamily: fonts.semibold, color: colors.ink }}>{row[0]}</Text>
          {row.slice(1).map((c, n) => (
            <Text key={`${key}-${n}`} style={{ color: colors.muted, lineHeight: 21 }}>
              {inlineBold(c, `${key}-${n}`)}
            </Text>
          ))}
        </View>,
      );
      i++;
      continue;
    }
    headers = [];

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(
        <Text
          key={key}
          style={{
            fontFamily: fonts.displaySemi,
            color: colors.ink,
            fontSize: level <= 1 ? 24 : level === 2 ? 18 : 15,
            marginTop: level <= 2 ? 22 : 14,
            marginBottom: 4,
          }}
        >
          {heading[2]}
        </Text>,
      );
      i++;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      out.push(
        <View key={key} style={{ flexDirection: 'row', gap: 8, paddingLeft: 4 }}>
          <Text style={{ color: colors.muted }}>{'•'}</Text>
          <Text style={{ flex: 1, color: colors.ink, lineHeight: 22 }}>
            {inlineBold(line.replace(/^\s*[-*]\s+/, ''), key)}
          </Text>
        </View>,
      );
      i++;
      continue;
    }

    if (line.startsWith('>')) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        quote.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      out.push(
        <View
          key={key}
          style={{
            borderLeftWidth: 3,
            borderLeftColor: colors.brand,
            paddingLeft: 12,
            paddingVertical: 6,
            marginVertical: 8,
          }}
        >
          <Text style={{ color: colors.muted, lineHeight: 21 }}>
            {inlineBold(quote.join(' '), key)}
          </Text>
        </View>,
      );
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      out.push(
        <View key={key} style={{ height: 1, backgroundColor: colors.border, marginVertical: 16 }} />,
      );
      i++;
      continue;
    }

    // paragraph — always consumes at least this line, so it cannot spin.
    const para: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^([#>|]|\s*[-*]\s|---+$)/.test(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    out.push(
      <Text key={key} style={{ color: colors.ink, lineHeight: 23 }}>
        {inlineBold(para.join(' '), key)}
      </Text>,
    );
  }

  return <View style={{ gap: 10 }}>{out}</View>;
}

/**
 * Full document, for a dedicated screen.
 *
 * With `version`, the text of an earlier version — the one a consent record
 * says someone accepted. It says it has been replaced before anything else, so
 * nobody reads superseded terms as the ones in force.
 */
export function PolicyDocument({
  type,
  version,
  onOpenCurrent,
}: {
  type: PolicyType;
  version?: string;
  /** Shown on an earlier version; the screen decides how to get there. */
  onOpenCurrent?: () => void;
}) {
  const policy = usePolicy(type, version);
  if (policy.isLoading) return <Loading />;
  if (policy.isError || !policy.data) {
    // A version the server does not hold is a real answer, not a network
    // problem — telling someone to check their connection would send them
    // retrying something that will never load.
    const missing = policy.error instanceof ApiError && policy.error.status === 404;
    return (
      <AlertNote tone="warn" icon={missing ? 'file-question-outline' : 'cloud-off-outline'}>
        {missing && version
          ? `Version ${version} of this document isn’t available.`
          : 'Couldn’t load this document. Check your connection and try again.'}
      </AlertNote>
    );
  }
  const doc = policy.data;
  return (
    <View style={{ gap: 10 }}>
      {doc.current ? null : (
        <>
          <AlertNote tone="info" icon="history">
            {`This is an earlier version (${doc.version}). It was replaced by version ${doc.currentVersion}.`}
          </AlertNote>
          {onOpenCurrent ? <Button title="Read the current version" onPress={onOpenCurrent} /> : null}
        </>
      )}
      <Text style={{ color: colors.muted, fontSize: 13 }}>Version {doc.version}</Text>
      <PolicyBody markdown={doc.body} />
    </View>
  );
}

/** The "Legal" card for a Profile screen — the documents this app's users agreed to. */
export function LegalLinks({ onOpen }: { onOpen: (type: PolicyType) => void }) {
  const app = useAppKind();
  return (
    <>
      <SectionTitle>Legal</SectionTitle>
      <Card>
        <ListRow
          icon="file-document-outline"
          iconTone="brandSoft"
          title="Terms of Service"
          subtitle="The rules for using Sua"
          onPress={() => onOpen('terms')}
        />
        <ListRow
          icon="shield-lock-outline"
          iconTone="brandSoft"
          title="Privacy Policy"
          subtitle="What we collect and your rights under Act 843"
          onPress={() => onOpen('privacy')}
        />
        {app === 'teacher' ? (
          <>
            <ListRow
              icon="card-account-details-outline"
              iconTone="brandSoft"
              title="Identity Verification Notice"
              subtitle="What we do with your Ghana Card and documents"
              onPress={() => onOpen('kyc_processing')}
            />
            <ListRow
              icon="shield-account-outline"
              iconTone="brandSoft"
              title="Child Safety & Code of Conduct"
              subtitle="The declaration you signed"
              onPress={() => onOpen('child_safety')}
            />
          </>
        ) : (
          <ListRow
            icon="account-child-outline"
            iconTone="brandSoft"
            title="Children’s Data Notice"
            subtitle="What we hold about your children, and who sees it"
            onPress={() => onOpen('child_data')}
          />
        )}
      </Card>
    </>
  );
}
