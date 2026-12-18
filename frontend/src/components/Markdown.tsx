import { colorTextBodyDefault, fontFamilyBase, fontSizeBodyM } from "@cloudscape-design/design-tokens";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { RLink } from "./common";

const ID = "[0-9a-f-]{36}";
// Pages of the app the assistant may link to. Anything else that is not an https link is shown as plain text.
const INTERNAL = new RegExp(`^/(projects(/${ID})?|accounts(/${ID})?|categories/${ID}|contacts(/${ID})?|transactions|budgets|trends|reports|import|rules|files|assistant)(\\?[\\w=&%.:-]*)?$`);

const components: Components = {
  a({ href, children }) {
    if (href && INTERNAL.test(href)) return <RLink to={href}>{children}</RLink>;
    if (href && /^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a>;
    return <span>{children}</span>;
  },
  // Remote images would let a model-written URL make your browser call a third-party server: show the description instead.
  img({ alt }) {
    return <span>{alt}</span>;
  },
  table({ children }) {
    return <div className="md-table"><table>{children}</table></div>;
  },
};

/** The assistant's Markdown: GitHub tables and lists, links that stay in the app, no raw HTML and no remote images. */
export default function SafeMarkdown({ children }: { children: string }) {
  return <div className="md" style={{ fontFamily: fontFamilyBase, fontSize: fontSizeBodyM, color: colorTextBodyDefault }}><Markdown remarkPlugins={[remarkGfm]} components={components}>{children}</Markdown></div>;
}
