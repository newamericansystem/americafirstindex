import { useMemo } from 'react';
import { renderMarkdown } from '../../lib/markdown';
import { useConfig } from '../../lib/config';
import Shell from './Shell';

export { renderMarkdown };

export default function Policy({ name, title }) {
  const { settings, loading } = useConfig();
  const value = settings[`page.${name}`];
  const md = typeof value === 'string' ? value : value?.markdown;
  const html = useMemo(() => (typeof md === 'string' ? renderMarkdown(md) : null), [md]);
  if (loading) return null;
  return (
    <Shell title={title} flag={null}>
      {html ? (
        <div className="acct-prose" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <p className="acct-lede">This page is not available yet.</p>
      )}
    </Shell>
  );
}
