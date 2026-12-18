/**
 * Client report 18 Dec 2026 (I17): the one call-to-action button of every ROBY-HUB e-mail.
 *
 * The client saw the label of "Consulter et signer le devis" in dark blue on the black button. Mail apps recolour
 * links (unvisited blue, visited purple) and several of them drop what the previous markup relied on:
 *  - Outlook desktop (Word engine) ignores an inline declaration that carries `!important`, and ignores padding and
 *    border-radius on a link: it gets its own VML shape, with the label in a <center> that is not a link text.
 *  - Gmail and Outlook.com keep inline styles: the white colour is written plainly (no `!important`) on the link AND
 *    on an inner <span>, so the label keeps it even when the app repaints the link itself.
 *  - Apps that read the <style> block get the same rule for every link state (:link, :visited, :hover, :active) and
 *    for Outlook.com's dark mode ([data-ogsc]).
 * The button colour is also on the table cell (bgcolor), so the shape stays when the link background is dropped.
 */
export const EMAIL_BUTTON_CLASS = "cta-button";
export const EMAIL_BUTTON_TEXT_COLOR = "#ffffff";

const DEFAULT_FONT = "'Segoe UI', Roboto, Arial, sans-serif";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The rules to put in the e-mail's <style> block (every template that draws a button includes them once). */
export function emailButtonCss(): string {
  const a = `a.${EMAIL_BUTTON_CLASS}`;
  const white = `color:${EMAIL_BUTTON_TEXT_COLOR} !important; text-decoration:none !important;`;
  return [
    `${a}, ${a}:link, ${a}:visited, ${a}:hover, ${a}:active, ${a}:focus, ${a} span { ${white} }`,
    `[data-ogsc] ${a}, [data-ogsc] ${a}:visited, [data-ogsc] ${a} span { ${white} }`,
    `@media (prefers-color-scheme: dark) { ${a}, ${a}:visited, ${a} span { ${white} } }`,
  ].join("\n    ");
}

export type EmailButtonOptions = {
  /** Raw URL (escaped here). */
  href: string;
  /** Raw label (escaped here). */
  label: string;
  /** Button colour (default: the navy of the document e-mails). */
  background?: string;
  /** Corner radius in px (999 = pill). */
  radius?: number;
  paddingY?: number;
  paddingX?: number;
  fontSize?: number;
  fontWeight?: number;
  fontFamily?: string;
  /** Minimum width of the button in px (also the least width of the Outlook shape). */
  minWidth?: number;
  /** Margin of the wrapping table, e.g. "24px 0 12px". */
  margin?: string;
  align?: "left" | "center";
};

/**
 * A button that stays readable in Outlook, Gmail and phone mail apps, before and after a click. Returns the Outlook
 * (VML) shape and, for every other app, a one-cell table with the link.
 */
export function emailButton(options: EmailButtonOptions): string {
  const {
    background = "#1a2e44",
    radius = 6,
    paddingY = 12,
    paddingX = 22,
    fontSize = 14,
    fontWeight = 600,
    fontFamily = DEFAULT_FONT,
    minWidth = 0,
    margin = "0",
    align = "left",
  } = options;
  const href = escapeHtml(options.href);
  const label = escapeHtml(options.label);
  const lineHeight = Math.round(fontSize * 1.4);
  const height = lineHeight + paddingY * 2;
  // Outlook needs a fixed width for the shape: the label's width is estimated from its length.
  const width = Math.max(minWidth, Math.round(options.label.length * fontSize * 0.62) + paddingX * 2);
  const arc = Math.min(50, Math.round((radius / height) * 100));
  const white = EMAIL_BUTTON_TEXT_COLOR;
  const tableAlign = align === "center" ? ' align="center"' : "";
  const tableMargin = align === "center" ? `margin:${margin};margin-left:auto;margin-right:auto;` : `margin:${margin};`;
  return `<!--[if mso]>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"${tableAlign} style="${tableMargin}"><tr><td>
<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:${height}px;v-text-anchor:middle;width:${width}px;" arcsize="${arc}%" stroke="f" fillcolor="${background}">
<w:anchorlock/>
<center style="color:${white};font-family:${fontFamily};font-size:${fontSize}px;font-weight:bold;">${label}</center>
</v:roundrect>
</td></tr></table>
<![endif]-->
<!--[if !mso]><!-->
<table role="presentation" cellpadding="0" cellspacing="0" border="0"${tableAlign} style="${tableMargin}">
  <tr>
    <td bgcolor="${background}" style="background-color:${background};border-radius:${radius}px;text-align:center;">
      <a href="${href}" target="_blank" class="${EMAIL_BUTTON_CLASS}" style="display:inline-block;padding:${paddingY}px ${paddingX}px;${minWidth ? `min-width:${Math.max(0, minWidth - paddingX * 2)}px;` : ""}background-color:${background};border-radius:${radius}px;color:${white};font-family:${fontFamily};font-size:${fontSize}px;line-height:${lineHeight}px;font-weight:${fontWeight};text-align:center;text-decoration:none;"><span style="color:${white};text-decoration:none;">${label}</span></a>
    </td>
  </tr>
</table>
<!--<![endif]-->`;
}
