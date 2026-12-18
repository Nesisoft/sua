import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/lib/auth';
import { AppShell } from '@/components/AppShell';
import { Login } from '@/routes/Login';
import { Verifications } from '@/routes/Verifications';
import { TeacherDetail } from '@/routes/TeacherDetail';
import { Bookings } from '@/routes/Bookings';
import { BookingDetail } from '@/routes/BookingDetail';
import { Sessions } from '@/routes/Sessions';
import { Disputes } from '@/routes/Disputes';
import { DisputeDetail } from '@/routes/DisputeDetail';
import { Safeguarding } from '@/routes/Safeguarding';
import { SafeguardingDetail } from '@/routes/SafeguardingDetail';
import { UnfundedContracts } from '@/routes/UnfundedContracts';
import { TutorPhotos } from '@/routes/TutorPhotos';
import { Reviews } from '@/routes/Reviews';
import { WelfareReports } from '@/routes/WelfareReports';
import { Payouts } from '@/routes/Payouts';
import { Refunds } from '@/routes/Refunds';
import { Payments } from '@/routes/Payments';
import { Reconciliation } from '@/routes/Reconciliation';
import { Metrics } from '@/routes/Metrics';
import { Catalog } from '@/routes/Catalog';
import { SchedulerOps } from '@/routes/SchedulerOps';
import { Compliance } from '@/routes/Compliance';
import { Conversations } from '@/routes/Conversations';

export function App() {
  const { session } = useAuth();
  if (!session) return <Login />;

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/verifications" replace />} />
        <Route path="/verifications" element={<Verifications />} />
        <Route path="/verifications/:teacherId" element={<TeacherDetail />} />
        <Route path="/bookings" element={<Bookings />} />
        <Route path="/bookings/:bookingId" element={<BookingDetail />} />
        <Route path="/sessions" element={<Sessions />} />
        <Route path="/disputes" element={<Disputes />} />
        <Route path="/disputes/:disputeId" element={<DisputeDetail />} />
        <Route path="/safeguarding" element={<Safeguarding />} />
        <Route path="/safeguarding/:caseId" element={<SafeguardingDetail />} />
        <Route path="/tutor-photos" element={<TutorPhotos />} />
        <Route path="/reviews" element={<Reviews />} />
        <Route path="/welfare-reports" element={<WelfareReports />} />
        <Route path="/unfunded" element={<UnfundedContracts />} />
        <Route path="/payouts" element={<Payouts />} />
        <Route path="/refunds" element={<Refunds />} />
        <Route path="/payments" element={<Payments />} />
        <Route path="/reconciliation" element={<Reconciliation />} />
        <Route path="/metrics" element={<Metrics />} />
        <Route path="/catalog" element={<Catalog />} />
        <Route path="/scheduler" element={<SchedulerOps />} />
        <Route path="/compliance" element={<Compliance />} />
        <Route path="/conversations" element={<Conversations />} />
        <Route path="*" element={<Navigate to="/verifications" replace />} />
      </Route>
    </Routes>
  );
}
