import { html } from 'lit';

function serializeAttributes(attributes = {}) {
  return Object.entries(attributes)
    .map(([name, value]) => `${name}="${String(value).replace(/"/g, '&quot;')}"`)
    .join(' ');
}

export function renderIcon(iconNode, size = 18, className = '') {
  const children = (iconNode || [])
    .map(([tag, attributes]) => `<${tag} ${serializeAttributes(attributes)}></${tag}>`)
    .join('');
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"',
    ' fill="none" stroke="black" stroke-width="2"',
    ' stroke-linecap="round" stroke-linejoin="round">',
    children,
    '</svg>',
  ].join('');
  const dataUrl = `data:image/svg+xml,${encodeURIComponent(svg)}`;

  return html`
    <span
      class="ui-icon ${className}"
      style=${`--icon-size:${size}px;--icon-url:url("${dataUrl}");`}
      aria-hidden="true"
    ></span>
  `;
}
