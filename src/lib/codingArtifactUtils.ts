export type ArtifactKind = 'html' | 'svg' | 'react' | 'code';

export interface CodingArtifact {
  id: string;
  version: number;
  messageId: string;
  title: string;
  kind: ArtifactKind;
  language: string;
  code: string;
  previewHtml: string | null;
  summaryText: string;
  lineCount: number;
  isComplete: boolean;
}

export interface ArtifactBuildStage {
  id: string;
  label: string;
  detail: string;
  status: 'done' | 'active' | 'pending';
}

export interface ArtifactBuildProgress {
  percent: number;
  activeLabel: string;
  linesWritten: number;
  hasCodeStarted: boolean;
  stages: ArtifactBuildStage[];
}

interface ParsedFenceBlock {
  language: string;
  code: string;
  closed: boolean;
  rawMatch: string;
}

const FENCE_REGEX = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)(```|$)/g;

function extractFenceBlocks(markdown: string): ParsedFenceBlock[] {
  const blocks: ParsedFenceBlock[] = [];
  FENCE_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FENCE_REGEX.exec(markdown)) !== null) {
    const language = (match[1] || '').trim().toLowerCase();
    const code = match[2] || '';
    const closed = match[3] === '```';
    blocks.push({
      language,
      code,
      closed,
      rawMatch: match[0],
    });
  }
  return blocks;
}

function stripTitleFromHtml(html: string): string | null {
  const titleMatch = /<title[^>]*>([^<]{2,80})<\/title>/i.exec(html);
  if (titleMatch?.[1]?.trim()) return titleMatch[1].trim();
  const h1Match = /<h1[^>]*>([^<]{2,80})<\/h1>/i.exec(html);
  if (h1Match?.[1]?.trim()) return h1Match[1].trim();
  return null;
}

function inferTitleFromText(summaryText: string, fallbackTitle?: string): string {
  const headingMatch = /^#{1,3}\s+(.{2,70})$/m.exec(summaryText);
  if (headingMatch?.[1]?.trim()) {
    return headingMatch[1].replace(/[*`]/g, '').trim();
  }
  if (fallbackTitle && fallbackTitle.trim().length >= 3) {
    const cleaned = fallbackTitle
      .replace(/^(build|create|make|design|write|generate|bani[ey]e?\s*dao|banao)\s+(me\s+)?(a|an|the|ekta|akti)?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 3) {
      const capped = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      return capped.length > 52 ? `${capped.slice(0, 49)}...` : capped;
    }
  }
  return 'Interactive Project';
}

function wrapStandaloneHtmlBody(bodyHtml: string, css?: string, js?: string): string {
  const trimmed = bodyHtml.trim();
  const hasDoctypeOrHtml = /<!doctype\s+html|<html[\s>]/i.test(trimmed);
  if (hasDoctypeOrHtml) {
    let doc = trimmed;
    if (css && css.trim()) {
      const styleTag = `<style>\n${css}\n</style>`;
      doc = /<\/head>/i.test(doc)
        ? doc.replace(/<\/head>/i, `${styleTag}\n</head>`)
        : `${styleTag}\n${doc}`;
    }
    if (js && js.trim()) {
      const scriptTag = `<script>\n${js}\n</script>`;
      doc = /<\/body>/i.test(doc)
        ? doc.replace(/<\/body>/i, `${scriptTag}\n</body>`)
        : `${doc}\n${scriptTag}`;
    }
    return doc;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Live Preview</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #ffffff; color: #0f172a; }
    ${css || ''}
  </style>
</head>
<body>
${trimmed}
${js ? `<script>\n${js}\n</script>` : ''}
</body>
</html>`;
}

function wrapSvgPreview(svgCode: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SVG Artifact</title>
  <style>
    html, body { margin: 0; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #f8fafc; overflow: auto; }
    svg { max-width: 96%; max-height: 96%; height: auto; }
  </style>
</head>
<body>
${svgCode}
</body>
</html>`;
}

function wrapReactArtifactPreview(reactCode: string): string {
  // Strip ES module import/export statements cleanly for browser Babel standalone execution
  const cleaned = reactCode
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/export\s+default\s+function\s+([A-Za-z0-9_]+)/, 'function $1')
    .replace(/export\s+default\s+/, 'const __DefaultExport = ')
    .replace(/export\s+(const|let|var|function|class)\s+/g, '$1 ');

  const componentMatch =
    /function\s+([A-Z][A-Za-z0-9_]*)\s*\(/.exec(cleaned) ||
    /const\s+([A-Z][A-Za-z0-9_]*)\s*=\s*/.exec(cleaned);
  const componentName = componentMatch?.[1] || '__DefaultExport';

  const safeCode = cleaned.replace(/<\/script>/gi, '<\\/script>');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Interactive React Artifact</title>
  <script src="https://unpkg.com/react@18/umd/react.production.min.js" crossorigin></script>
  <script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js" crossorigin></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    html, body, #root { margin: 0; min-height: 100vh; width: 100%; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/babel" data-presets="react,typescript">
    const { useState, useEffect, useMemo, useRef, useCallback, useReducer } = React;
    ${safeCode}
    const __RootComponent = typeof ${componentName} !== 'undefined' ? ${componentName} : (typeof App !== 'undefined' ? App : null);
    if (__RootComponent) {
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(__RootComponent));
    }
  </script>
</body>
</html>`;
}

/**
 * Injects a lightweight runtime error reporter so the parent Artifact Canvas can offer
 * a 1-click "Fix with AI" button if the generated app throws an unhandled JS exception.
 */
export function buildSandboxedPreviewHtml(rawHtml: string, artifactId: string): string {
  const bridgeScript = `<script>
(function() {
  var id = ${JSON.stringify(artifactId)};
  function report(msg) {
    try {
      window.parent.postMessage({ type: 'sosta-artifact-error', artifactId: id, message: String(msg || 'Runtime error') }, '*');
    } catch (_) {}
  }
  window.addEventListener('error', function(e) {
    report(e && e.message ? e.message : 'Script runtime error');
  });
  window.addEventListener('unhandledrejection', function(e) {
    var reason = e && e.reason ? (e.reason.message || String(e.reason)) : 'Unhandled promise rejection';
    report(reason);
  });
})();
</script>`;

  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head([^>]*)>/i, `<head$1>\n${bridgeScript}`);
  }
  if (/<html[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html([^>]*)>/i, `<html$1>\n<head>${bridgeScript}</head>`);
  }
  return `${bridgeScript}\n${rawHtml}`;
}

export function extractCodingArtifactFromMarkdown(params: {
  content: string;
  version: number;
  messageId: string;
  fallbackTitle?: string;
}): CodingArtifact | null {
  const { content, version, messageId, fallbackTitle } = params;
  if (!content || !content.trim()) return null;

  const blocks = extractFenceBlocks(content);
  if (blocks.length === 0) return null;

  const htmlBlock = blocks.find((b) => b.language === 'html' || b.language === 'htm');
  const cssBlock = blocks.find((b) => b.language === 'css');
  const jsBlock = blocks.find(
    (b) => b.language === 'js' || b.language === 'javascript'
  );
  const svgBlock = blocks.find((b) => b.language === 'svg');
  const reactBlock = blocks.find(
    (b) => b.language === 'jsx' || b.language === 'tsx'
  );

  // Strip extracted code blocks from chat summary so the canvas/thread stays visually clean
  let summaryText = content;
  for (const b of blocks) {
    summaryText = summaryText.replace(b.rawMatch, '').trim();
  }
  summaryText = summaryText.replace(/\n{3,}/g, '\n\n').trim();

  if (htmlBlock) {
    const combinedHtml = wrapStandaloneHtmlBody(
      htmlBlock.code,
      cssBlock?.code,
      jsBlock?.code
    );
    const title =
      stripTitleFromHtml(combinedHtml) || inferTitleFromText(summaryText, fallbackTitle);
    return {
      id: `artifact-${messageId}-v${version}`,
      version,
      messageId,
      title,
      kind: 'html',
      language: 'html',
      code: combinedHtml,
      previewHtml: combinedHtml,
      summaryText,
      lineCount: combinedHtml.split('\n').length,
      isComplete: htmlBlock.closed,
    };
  }

  if (svgBlock) {
    const previewHtml = wrapSvgPreview(svgBlock.code);
    return {
      id: `artifact-${messageId}-v${version}`,
      version,
      messageId,
      title: inferTitleFromText(summaryText, fallbackTitle),
      kind: 'svg',
      language: 'svg',
      code: svgBlock.code.trim(),
      previewHtml,
      summaryText,
      lineCount: svgBlock.code.split('\n').length,
      isComplete: svgBlock.closed,
    };
  }

  if (reactBlock) {
    const previewHtml = wrapReactArtifactPreview(reactBlock.code);
    return {
      id: `artifact-${messageId}-v${version}`,
      version,
      messageId,
      title: inferTitleFromText(summaryText, fallbackTitle),
      kind: 'react',
      language: reactBlock.language || 'tsx',
      code: reactBlock.code.trim(),
      previewHtml,
      summaryText,
      lineCount: reactBlock.code.split('\n').length,
      isComplete: reactBlock.closed,
    };
  }

  // Fallback for pure backend/algorithm code (Python, SQL, Go, TypeScript, etc.)
  const primary = blocks.reduce((longest, cur) =>
    cur.code.length > longest.code.length ? cur : longest
  );
  const looksLikeHtmlWithoutLang =
    !primary.language && /<!doctype\s+html|<html[\s>]|<body[\s>]/i.test(primary.code);

  if (looksLikeHtmlWithoutLang) {
    const combinedHtml = wrapStandaloneHtmlBody(primary.code);
    return {
      id: `artifact-${messageId}-v${version}`,
      version,
      messageId,
      title: stripTitleFromHtml(combinedHtml) || inferTitleFromText(summaryText, fallbackTitle),
      kind: 'html',
      language: 'html',
      code: combinedHtml,
      previewHtml: combinedHtml,
      summaryText,
      lineCount: combinedHtml.split('\n').length,
      isComplete: primary.closed,
    };
  }

  return {
    id: `artifact-${messageId}-v${version}`,
    version,
    messageId,
    title: inferTitleFromText(summaryText, fallbackTitle),
    kind: 'code',
    language: primary.language || 'code',
    code: primary.code.trim(),
    previewHtml: null,
    summaryText,
    lineCount: primary.code.split('\n').length,
    isComplete: primary.closed,
  };
}

/**
 * Computes real-time, stream-driven build progress milestones so Desktop & Mobile
 * users clearly see what the AI is currently building and how far along it is.
 */
export function computeArtifactBuildProgress(
  streamingText: string,
  isStreaming: boolean
): ArtifactBuildProgress {
  const text = streamingText || '';
  const hasCodeStarted = /```/.test(text);
  const blocks = extractFenceBlocks(text);
  const primaryCode = blocks[0]?.code || '';
  const linesWritten = primaryCode ? primaryCode.split('\n').length : 0;

  const hasStyling =
    /<style[\s>]|@media|display:\s*(flex|grid)|class(Name)?=|background/i.test(primaryCode);
  const hasStructure =
    /<body[\s>]|<main[\s>]|<section[\s>]|<header[\s>]|<div[\s>]|return\s*\(/i.test(primaryCode);
  const hasLogic =
    /<script[\s>]|addEventListener|function\s+[a-zA-Z]|useState|const\s+\w+\s*=/i.test(primaryCode);
  const isClosed = Boolean(blocks[0]?.closed);

  let activeIdx = 0;
  let percent = 12;

  if (!isStreaming && text.trim().length > 0) {
    activeIdx = 5;
    percent = 100;
  } else if (isClosed) {
    activeIdx = 4;
    percent = 94;
  } else if (hasLogic) {
    activeIdx = 3;
    percent = Math.min(88, 68 + Math.floor(linesWritten / 12));
  } else if (hasStructure) {
    activeIdx = 2;
    percent = Math.min(64, 44 + Math.floor(linesWritten / 10));
  } else if (hasStyling || hasCodeStarted) {
    activeIdx = 1;
    percent = Math.min(40, 22 + Math.floor(linesWritten / 8));
  } else if (text.trim().length > 0) {
    activeIdx = 0;
    percent = 18;
  }

  const defs: Array<{ id: string; label: string; detail: string }> = [
    {
      id: 'plan',
      label: 'Understanding your idea & architecture',
      detail: 'Mapping layout, components, and user interactions',
    },
    {
      id: 'style',
      label: 'Designing visual styles & responsive layout',
      detail: 'Building color system, spacing, and mobile/desktop framing',
    },
    {
      id: 'ui',
      label: 'Building interface & interactive elements',
      detail: 'Creating controls, views, and accessible DOM structure',
    },
    {
      id: 'logic',
      label: 'Wiring live logic & interactivity',
      detail: 'Connecting state, actions, and instant feedback',
    },
    {
      id: 'preview',
      label: 'Compiling live preview',
      detail: 'Preparing interactive sandbox canvas',
    },
  ];

  const stages: ArtifactBuildStage[] = defs.map((def, idx) => ({
    ...def,
    status:
      idx < activeIdx
        ? 'done'
        : idx === activeIdx && activeIdx < defs.length
        ? 'active'
        : 'pending',
  }));

  const activeStage = stages.find((s) => s.status === 'active') || stages[stages.length - 1];

  return {
    percent,
    activeLabel: !isStreaming && text.trim().length > 0 ? 'Live preview ready' : activeStage.label,
    linesWritten,
    hasCodeStarted,
    stages,
  };
}

export function getArtifactExtensionLabel(
  artifact: Pick<CodingArtifact, 'language' | 'kind'>
): string {
  if (artifact.kind === 'html') return '.html';
  if (artifact.kind === 'svg') return '.svg';
  if (artifact.kind === 'react') return '.tsx';

  const extMap: Record<string, string> = {
    typescript: 'ts',
    ts: 'ts',
    javascript: 'js',
    js: 'js',
    python: 'py',
    py: 'py',
    sql: 'sql',
    css: 'css',
    json: 'json',
    go: 'go',
    rust: 'rs',
    java: 'java',
    cpp: 'cpp',
    c: 'c',
    bash: 'sh',
    sh: 'sh',
    markdown: 'md',
    md: 'md',
  };
  const ext = extMap[artifact.language.toLowerCase()] || 'txt';
  return `.${ext}`;
}

export function getArtifactTypeBadgeLabel(
  artifact: Pick<CodingArtifact, 'language' | 'kind'>
): string {
  if (artifact.kind === 'html') return 'HTML';
  if (artifact.kind === 'svg') return 'SVG';
  if (artifact.kind === 'react') return 'REACT';
  return (artifact.language || 'CODE').toUpperCase();
}

export function getArtifactCardSubtitle(
  artifact: Pick<CodingArtifact, 'language' | 'kind'>
): string {
  if (artifact.kind === 'html') return 'HTML page';
  if (artifact.kind === 'svg') return 'SVG graphic';
  if (artifact.kind === 'react') return 'React component';
  const lang = (artifact.language || 'code').trim();
  const label = lang.charAt(0).toUpperCase() + lang.slice(1).toLowerCase();
  return `${label} code`;
}

export function getArtifactByteSizeLabel(code: string): string {
  const bytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(code).length
      : code.length;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 10) return `${kb.toFixed(1)} KB`;
  return `${Math.round(kb)} KB`;
}

export function extractArtifactPlainText(
  artifact: Pick<CodingArtifact, 'code' | 'kind'>
): string {
  const raw = artifact.code || '';
  if (artifact.kind !== 'html' && artifact.kind !== 'svg') {
    return raw.trim();
  }
  const stripped = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|section|article|header|footer|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return stripped || raw.trim();
}

export function getArtifactDownloadFilename(
  artifact: Pick<CodingArtifact, 'title' | 'language' | 'kind'>
): string {
  const slug =
    artifact.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'sostaai-project';

  const ext = getArtifactExtensionLabel(artifact);
  return `${slug}${ext}`;
}

export function downloadArtifactCode(artifact: Pick<CodingArtifact, 'title' | 'language' | 'kind' | 'code'>): void {
  const filename = getArtifactDownloadFilename(artifact);
  const mime =
    artifact.kind === 'html'
      ? 'text/html;charset=utf-8'
      : artifact.kind === 'svg'
      ? 'image/svg+xml;charset=utf-8'
      : 'text/plain;charset=utf-8';
  const blob = new Blob([artifact.code], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareArtifactCode(
  artifact: Pick<CodingArtifact, 'title' | 'language' | 'kind' | 'code'>
): Promise<'shared' | 'copied' | 'failed'> {
  const filename = getArtifactDownloadFilename(artifact);
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file =
        typeof File !== 'undefined'
          ? new File([artifact.code], filename, { type: 'text/plain' })
          : null;
      if (file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: artifact.title,
          text: `${artifact.title} — Built with SostaAI`,
          files: [file],
        });
        return 'shared';
      }
      await navigator.share({
        title: artifact.title,
        text: `${artifact.title}\n\n${artifact.code}`,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
    }
  }
  try {
    await navigator.clipboard.writeText(artifact.code);
    return 'copied';
  } catch {
    return 'failed';
  }
}
