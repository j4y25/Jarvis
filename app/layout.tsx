import "./globals.css";

export const metadata = {
  title: "JARVIS • Full-Stack 3D Voice AI",
  description: "Interactive 3D Holographic AI Assistant with Voice Commands, Live Tools, and Multi-Provider Intelligence.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
