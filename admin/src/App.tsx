import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/lib/auth';
import { AppShell } from '@/components/AppShell';
import { Placeholder } from '@/components/common';
import { Login } from '@/routes/Login';
import { Verifications } from '@/routes/Verifications';
import { TeacherDetail } from '@/routes/TeacherDetail';

export function App() {
  const { session } = useAuth();
  if (!session) return <Login />;

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/verifications" replace />} />
        <Route path="/verifications" element={<Verifications />} />
        <Route path="/verifications/:teacherId" element={<TeacherDetail />} />
        <Route path="/bookings" element={<Placeholder title="Booking match" />} />
        <Route path="/disputes" element={<Placeholder title="Disputes" />} />
        <Route path="/safeguarding" element={<Placeholder title="Safeguarding" />} />
        <Route path="/payouts" element={<Placeholder title="Payouts" />} />
        <Route path="/reconciliation" element={<Placeholder title="Reconciliation" />} />
        <Route path="/metrics" element={<Placeholder title="Metrics" />} />
        <Route path="*" element={<Navigate to="/verifications" replace />} />
      </Route>
    </Routes>
  );
}
