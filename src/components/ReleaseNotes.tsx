import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

export default function ReleaseNotes({ markdown }: { markdown: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(markdown || '', { async: false });
    return DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } });
  }, [markdown]);

  if (!markdown.trim()) {
    return <p className="muted">该版本未填写更新说明。</p>;
  }
  return <div className="md-body" dangerouslySetInnerHTML={{ __html: html }} />;
}
