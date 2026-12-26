import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Sidebar } from "../web/src/components/SidebarMenu";

function render(mobile: boolean) {
  return renderToStaticMarkup(
    <Sidebar mobile={mobile} onFind={() => {}}>
      <nav aria-label="Main navigation"><a href="#/settings">Settings</a></nav>
    </Sidebar>,
  );
}

describe("responsive sidebar", () => {
  test("a closed mobile drawer keeps its links out of the tab order", () => {
    const html = render(true);
    expect(html).toContain('aria-label="Open navigation menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="OpenHack home"');
    expect(html).toContain("Find");
    expect(html).not.toContain('href="#/settings"');
  });

  test("desktop exposes the sidebar links without a drawer trigger", () => {
    const html = render(false);
    expect(html).toContain('aria-label="Main navigation"');
    expect(html).toContain('href="#/settings"');
    expect(html).not.toContain('aria-label="Open navigation menu"');
  });
});
