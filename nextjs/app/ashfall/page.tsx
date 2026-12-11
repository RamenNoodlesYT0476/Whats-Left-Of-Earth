// Example App Router route: copy to app/ashfall/page.tsx in your Next.js project (and AshfallGame.tsx to components/).
import AshfallGame from '../../components/AshfallGame';

export const metadata = { title: 'Whats Left of Earth', description: 'The Post Apocalypse Combat Game' };

export default function Page() {
  return (
    <main style={{ position: 'fixed', inset: 0, background: '#1a1b26' }}>
      <AshfallGame />
    </main>
  );
}
