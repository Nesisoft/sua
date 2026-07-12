import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import QRCode from 'react-native-qrcode-svg';
import { Button, Muted } from '../ui';

/** Renders a check-in nonce as a QR code for the counter-party to scan. */
export function QrView({ value, size = 220 }: { value: string; size?: number }) {
  return (
    <View style={{ alignItems: 'center', padding: 12 }}>
      <QRCode value={value} size={size} />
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
    return (
      <View style={{ gap: 8 }}>
        <Muted>Camera access is needed to scan the check-in code.</Muted>
        <Button title="Allow camera" primary onPress={requestPermission} />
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
