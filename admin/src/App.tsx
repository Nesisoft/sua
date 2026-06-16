import { formatMinor } from '@sua/shared';

export function App() {
  return (
    <main>
      <h1>Sua Admin</h1>
      <p>Operations console — Phase 0 skeleton.</p>
      <p>Example booking fee: {formatMinor(8000, 'GHS')}</p>
    </main>
  );
}
