/**
 * @file DriftAuthShell.tsx
 * @description The layout every signed-out screen sits in, on Frameer's AuthShell (the `split` layout) and its shared sign-in parts: the form on the left under the Drift brand (AuthBrand) and a status chip naming this server ("drift.home · online · v0.9", serverStatusLine), and on wide screens the Drift mark on the right (SignInArt). The chip's words and the footnote are Drift's; the layout, the brand and the heading order are Frameer's.
 * Used by: LoginForm and the claim, verify-email and confirm-email-change routes.
 */
import type { ReactNode } from 'react';
import { AuthShell, ServerStatusChip } from '@frameer/shell/AuthShell';
import { AuthBrand, serverStatusLine } from '@frameer/shell/AuthParts';
import { useConfigStore } from '@/stores/configStore';
import { SignInArt } from './SignInArt';

interface DriftAuthShellProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
}

/** The chip under the brand: the server's name, whether it answered, and its version. */
function ServerStatus() {
  const config = useConfigStore((s) => s.config);
  const isLoading = useConfigStore((s) => s.isLoading);
  const error = useConfigStore((s) => s.error);
  const line = serverStatusLine({ name: config.serverName || window.location.hostname, version: config.version, loading: isLoading && !config.version, failed: error !== null });
  return <ServerStatusChip online={line.online}>{line.text}</ServerStatusChip>;
}

export function DriftAuthShell({ title, subtitle, children }: DriftAuthShellProps) {
  return (
    <AuthShell brand={<AuthBrand app="drift" name="Drift" />} status={<ServerStatus />} title={title} subtitle={subtitle} footnote="Your files stay on this server." art={<SignInArt />}>
      {children}
    </AuthShell>
  );
}
