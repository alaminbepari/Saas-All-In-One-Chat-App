import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSandboxedPreviewHtml,
  computeArtifactBuildProgress,
  extractArtifactPlainText,
  extractCodingArtifactFromMarkdown,
  getArtifactByteSizeLabel,
  getArtifactCardSubtitle,
  getArtifactDownloadFilename,
  getArtifactExtensionLabel,
  getArtifactTypeBadgeLabel,
} from './codingArtifactUtils';

test('extractCodingArtifactFromMarkdown parses complete HTML artifact, strips code from summary, and reads title', () => {
  const md = `Here is your interactive expense tracker.

\`\`\`html
<!DOCTYPE html>
<html lang="en">
<head><title>Smart Expense Tracker</title><style>body { margin: 0; }</style></head>
<body><main><h1>Expense Tracker</h1></main><script>console.log('ready');</script></body>
</html>
\`\`\``;

  const artifact = extractCodingArtifactFromMarkdown({
    content: md,
    version: 1,
    messageId: 'msg-1',
    fallbackTitle: 'Build an expense tracker',
  });

  assert.ok(artifact);
  assert.equal(artifact.kind, 'html');
  assert.equal(artifact.title, 'Smart Expense Tracker');
  assert.equal(artifact.isComplete, true);
  assert.equal(artifact.summaryText, 'Here is your interactive expense tracker.');
  assert.ok(artifact.previewHtml?.includes('<!DOCTYPE html>'));
  assert.equal(getArtifactDownloadFilename(artifact), 'smart-expense-tracker.html');
});

test('extractCodingArtifactFromMarkdown combines separate HTML + CSS + JS code fences into one live preview', () => {
  const md = `Built a counter widget:
\`\`\`html
<div id="app"><button id="inc">0</button></div>
\`\`\`
\`\`\`css
#inc { padding: 12px; }
\`\`\`
\`\`\`js
document.getElementById('inc').addEventListener('click', () => {});
\`\`\``;

  const artifact = extractCodingArtifactFromMarkdown({
    content: md,
    version: 2,
    messageId: 'msg-2',
    fallbackTitle: 'Make a counter widget',
  });

  assert.ok(artifact);
  assert.equal(artifact.kind, 'html');
  assert.ok(artifact.previewHtml?.includes('#inc { padding: 12px; }'));
  assert.ok(artifact.previewHtml?.includes("addEventListener('click'"));
  assert.equal(artifact.summaryText, 'Built a counter widget:');
});

test('extractCodingArtifactFromMarkdown wraps React TSX and SVG artifacts into runnable sandbox HTML', () => {
  const reactMd = `Interactive timer:\n\`\`\`tsx\nexport default function TimerApp() { const [n, setN] = useState(0); return <button onClick={() => setN(n+1)}>{n}</button>; }\n\`\`\``;
  const reactArt = extractCodingArtifactFromMarkdown({
    content: reactMd,
    version: 1,
    messageId: 'msg-react',
    fallbackTitle: 'Build a timer app',
  });
  assert.ok(reactArt);
  assert.equal(reactArt.kind, 'react');
  assert.ok(reactArt.previewHtml?.includes('react.production.min.js'));
  assert.ok(reactArt.previewHtml?.includes('TimerApp'));

  const svgMd = `Architecture diagram:\n\`\`\`svg\n<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" /></svg>\n\`\`\``;
  const svgArt = extractCodingArtifactFromMarkdown({
    content: svgMd,
    version: 1,
    messageId: 'msg-svg',
    fallbackTitle: 'Draw architecture diagram',
  });
  assert.ok(svgArt);
  assert.equal(svgArt.kind, 'svg');
  assert.ok(svgArt.previewHtml?.includes('<circle cx="50"'));
});

test('computeArtifactBuildProgress advances milestones accurately from live streaming content', () => {
  const p0 = computeArtifactBuildProgress('Designing your app...', true);
  assert.equal(p0.stages[0].status, 'active');
  assert.ok(p0.percent < 25);

  const pStyle = computeArtifactBuildProgress('Summary\n```html\n<!DOCTYPE html><style>body{display:flex}</style>', true);
  assert.equal(pStyle.stages[0].status, 'done');
  assert.equal(pStyle.stages[1].status, 'active');

  const pLogic = computeArtifactBuildProgress(
    'Summary\n```html\n<!DOCTYPE html><style>body{display:flex}</style><body><main></main><script>addEventListener("click",()=>{})</script>',
    true
  );
  assert.equal(pLogic.stages[2].status, 'done');
  assert.equal(pLogic.stages[3].status, 'active');

  const pDone = computeArtifactBuildProgress(
    'Summary\n```html\n<!DOCTYPE html><body>Hi</body></html>\n```',
    false
  );
  assert.equal(pDone.percent, 100);
  assert.ok(pDone.stages.every((s) => s.status === 'done'));
});

test('buildSandboxedPreviewHtml injects safe error bridge inside head tag', () => {
  const wrapped = buildSandboxedPreviewHtml(
    '<!DOCTYPE html><html><head><title>App</title></head><body>OK</body></html>',
    'art-1'
  );
  assert.ok(wrapped.includes('sosta-artifact-error'));
  assert.ok(wrapped.includes('art-1'));
});

test('artifact metadata helpers format extensions, badges, subtitles, byte sizes, and plain text cleanly', () => {
  assert.equal(getArtifactExtensionLabel({ kind: 'html', language: 'html' }), '.html');
  assert.equal(getArtifactExtensionLabel({ kind: 'react', language: 'tsx' }), '.tsx');
  assert.equal(getArtifactExtensionLabel({ kind: 'svg', language: 'svg' }), '.svg');
  assert.equal(getArtifactExtensionLabel({ kind: 'code', language: 'python' }), '.py');

  assert.equal(getArtifactTypeBadgeLabel({ kind: 'html', language: 'html' }), 'HTML');
  assert.equal(getArtifactTypeBadgeLabel({ kind: 'react', language: 'tsx' }), 'REACT');
  assert.equal(getArtifactCardSubtitle({ kind: 'html', language: 'html' }), 'HTML page');
  assert.equal(getArtifactCardSubtitle({ kind: 'react', language: 'tsx' }), 'React component');
  assert.equal(getArtifactCardSubtitle({ kind: 'code', language: 'python' }), 'Python code');

  assert.equal(getArtifactByteSizeLabel('hello'), '5 B');
  assert.equal(getArtifactByteSizeLabel('a'.repeat(2048)), '2.0 KB');
  assert.equal(getArtifactByteSizeLabel('a'.repeat(23552)), '23 KB');

  const plain = extractArtifactPlainText({
    kind: 'html',
    code: '<!DOCTYPE html><html><head><style>.a{color:red}</style><script>alert(1)</script></head><body><h1>FlowDesk</h1><p>Fast &amp; simple.</p></body></html>',
  });
  assert.ok(plain.includes('FlowDesk'));
  assert.ok(plain.includes('Fast & simple.'));
  assert.ok(!plain.includes('alert(1)'));
  assert.ok(!plain.includes('color:red'));
});
