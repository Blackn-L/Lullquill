import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { versionDiff } from '@/lib/version-diff';
import '@/styles/version-preview.css';

interface PreviewProps {
  before: string;
  current: string;
  label: '历史版本' | '磁盘版本';
}

const marks = { before: '−', current: '+', same: ' ', gap: ' ' };

export function VersionPreview({ before, current, label }: PreviewProps) {
  const [original, setOriginal] = useState(false);
  const [feedback, setFeedback] = useState('');
  const text = useRef<HTMLTextAreaElement>(null);
  const { rows, notice } = useMemo(() => versionDiff(before, current), [before, current]);

  async function copy() {
    const source = text.current;
    try {
      await navigator.clipboard.writeText(before);
      if (text.current === source) setFeedback('已复制');
    } catch {
      if (!source || text.current !== source) return;
      source.focus();
      source.select();
      setFeedback('请使用系统复制快捷键');
    }
  }

  return (
    <section className="version-preview" aria-label={label + '预览'}>
      <div className="version-preview-bar">
        {original ? <span>{label}</span> : (
          <>
            <span className="version-before">− {label}</span>
            <span className="version-current">+ 当前内容</span>
          </>
        )}
        <span className="modal-footer__spacer" role="status">{feedback}</span>
        {original && (
          <Button size="sm" variant="ghost" onClick={copy} disabled={!before}>复制原文</Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setFeedback('');
            setOriginal(!original);
          }}
        >
          {original ? '查看差异' : '查看原文'}
        </Button>
      </div>
      {original ? (
        <textarea
          ref={text}
          className="version-text"
          aria-label={label + '原文'}
          value={before}
          readOnly
          spellCheck={false}
          placeholder="此版本为空。"
        />
      ) : (
        <>
          {notice && <p role="status" className="version-hint">{notice}</p>}
          {rows.length > 0 && (
            <div className="version-text" role="region" tabIndex={0} aria-label={label + '与当前内容的差异'}>
              {rows.map(({ kind, line, text }, index) => (
                <div className={'version-line version-' + kind} key={index}>
                  <span className="version-gutter">{line || ''} {marks[kind]}</span>
                  <span>{text}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
