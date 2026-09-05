import { useEffect, useState } from 'react';
import { Linking, Text, useWindowDimensions, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import QRCode from 'react-native-qrcode-svg';
import { AlertNote, Button, Field, Muted, Segmented } from '../ui';
import { colors, fonts } from '../theme';

/** `ABCD-EFGH` — how a check-in code is shown so it can be read aloud or typed. */
export function formatCheckinCode(nonce: string): string {
  return nonce.length === 8 ? `${nonce.slice(0, 4)}-${nonce.slice(4)}` : nonce;
}

/**
 * Renders a check-in nonce as a QR code, with the code printed underneath.
 *
 * The printed code is not decoration: it is the fallback when the other phone's
 * camera is hard-denied, cracked or flat. Without it, a lesson that genuinely
 * happened ends as a terminal `teacher_no_show` with the escrow trapped.
 */
export function QrView({
  value,
  size = 220,
  showCode = true,
}: {
  value: string;
  size?: number;
  showCode?: boolean;
}) {
  return (
    <View style={{ alignItems: 'center', padding: 12, gap: 10 }}>
      <QRCode value={value} size={size} />
      {showCode ? (
        <View style={{ alignItems: 'center', gap: 2 }}>
          <Muted>Can’t scan? Enter this code</Muted>
          <Text
            selectable
            style={{
              fontFamily: fonts.displaySemi,
              fontSize: 26,
              letterSpacing: 3,
              color: colors.ink,
            }}
          >
            {formatCheckinCode(value)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** Type the code off the other phone's screen when the camera won't do it. */
export function ManualCodeEntry({
  onSubmit,
  busy,
  label = 'Enter the code shown on their screen',
}: {
  onSubmit: (code: string) => void;
  busy?: boolean;
  label?: string;
}) {
  const [code, setCode] = useState('');
  // The server normalises case, dashes and Crockford look-alikes, so anything
  // roughly the right length is worth submitting.
  const ready = code.replace(/[\s-]/g, '').length >= 8;
  return (
    <View style={{ gap: 8 }}>
      <Field
        label={label}
        value={code}
        onChangeText={setCode}
        placeholder="ABCD-EFGH"
        autoCapitalize="characters"
        autoCorrect={false}
      />
      <Button
        title="Check in with code"
        primary
        disabled={!ready}
        loading={busy}
        icon="keyboard-outline"
        onPress={() => onSubmit(code)}
      />
    </View>
  );
}

/**
 * Camera QR scanner for the mutual check-in. Calls `onScan` once with the decoded
 * string (the nonce). Requests camera permission on first use.
 */
export function CheckinScanner({ onScan }: { onScan: (data: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [done, setDone] = useState(false);
  const { width } = useWindowDimensions();
  // A concrete square so the camera fills a real area — a parent that centre-aligns
  // its children would otherwise collapse a width-less camera view to a thin sliver.
  // width − 96 leaves room for the green screen padding (~48) + the qr card padding (~36).
  const size = Math.min(width - 96, 300);

  if (!permission) {
    return <Muted>Preparing camera…</Muted>;
  }
  if (!permission.granted) {
    // A hard denial cannot be re-prompted — `requestPermission()` silently
    // no-ops forever, which is a dead end in the middle of a lesson. Send them
    // to Settings, and make sure the typed code is offered either way.
    const hardDenied = permission.canAskAgain === false;
    return (
      <View style={{ gap: 8 }}>
        <AlertNote tone="warn" icon="camera-off-outline">
          {hardDenied
            ? 'Camera access is blocked for Sua. Turn it on in Settings, or type the code instead.'
            : 'Camera access is needed to scan the check-in code.'}
        </AlertNote>
        <Button
          title={hardDenied ? 'Open settings' : 'Allow camera'}
          primary
          onPress={() => {
            if (hardDenied) void Linking.openSettings();
            else void requestPermission();
          }}
        />
      </View>
    );
  }
  return (
    <View style={{ width: size, height: size, alignSelf: 'center', borderRadius: 16, overflow: 'hidden', backgroundColor: '#000' }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (done) return;
          setDone(true);
          onScan(data);
        }}
      />
    </View>
  );
}

/**
 * The check-in step: scan the other phone's QR, or type the code off its screen.
 *
 * Both are first-class. The previous screen stacked the scanner and the code
 * field as two separate cards, which (a) never actually asked the user which
 * they wanted and (b) overflowed the non-scrolling check-in screen — the heading
 * was clipped off the top and the code field ran off the bottom, which is what
 * this replaces.
 *
 * Defaults to whichever will actually work: typing, when the camera has been
 * hard-denied, so nobody lands on a dead scanner mid-lesson.
 */
export function CheckinCapture({
  onSubmit,
  busy,
  scanHint,
  codeLabel,
}: {
  /** Called with the scanned or typed code. */
  onSubmit: (code: string) => void;
  busy?: boolean;
  /** What the camera should be pointed at, e.g. "your tutor's code". */
  scanHint?: string;
  codeLabel?: string;
}) {
  const [permission] = useCameraPermissions();
  const [mode, setMode] = useState<'scan' | 'type'>('scan');

  // A hard denial cannot be re-prompted, so the scanner is a dead end — open on
  // the tab that can still complete the check-in. Runs as an effect (not initial
  // state) because permission resolves asynchronously, and only while the user
  // has not already made a choice of their own.
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!touched && permission && !permission.granted && permission.canAskAgain === false) {
      setMode('type');
    }
  }, [permission, touched]);

  return (
    <View style={{ gap: 14, alignSelf: 'stretch' }}>
      <Segmented
        value={mode}
        onChange={(v) => {
          setTouched(true);
          setMode(v);
        }}
        options={[
          { value: 'scan', label: 'Scan QR' },
          { value: 'type', label: 'Enter code' },
        ]}
      />
      {mode === 'scan' ? (
        <View style={{ gap: 10 }}>
          <CheckinScanner onScan={onSubmit} />
          {scanHint ? (
            <Muted style={{ textAlign: 'center' }}>Point your camera at {scanHint}.</Muted>
          ) : null}
        </View>
      ) : (
        <ManualCodeEntry onSubmit={onSubmit} busy={busy} label={codeLabel} />
      )}
    </View>
  );
}
