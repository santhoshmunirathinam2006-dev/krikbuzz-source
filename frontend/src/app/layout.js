import './globals.css';

export const metadata = {
  title: 'Krikbuzz Live — Real-Time Cricket Match Centre',
  description: 'Live cricket scoreboard, ball-by-ball AI commentary, predictions, and fan chat.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
