import './globals.css';

export const metadata = {
  title: 'Mini Task Manager',
  description: 'A small PHP, MySQL and Next.js Kubernetes learning app',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
