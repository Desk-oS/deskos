import { test } from "node:test";
import assert from "node:assert/strict";
import { DESKS } from "../src/catalog.js";
import { faqEntries, generalHelpBlocks, guideBlocks, guideMarkdown } from "../src/guides.js";
import { guidePage, guidesIndex, helpPanel } from "../src/pages.js";
import { esc } from "../src/lib.js";

const env = { SUPPORT_EMAIL: "help@example.test", SUPPORT_WHATSAPP: "" };

test("Help Centre preserves every general-help and FAQ entry", () => {
  const html = guidesIndex(env);
  for (const block of generalHelpBlocks(env)) {
    assert(html.includes(esc(block.h)), "general heading: " + block.h);
    assert(html.includes(esc(block.p)), "general paragraph: " + block.p);
  }
  for (const [question, answer] of faqEntries()) {
    assert(html.includes(esc(question)), "FAQ question: " + question);
    assert(html.includes(esc(answer)), "FAQ answer: " + question);
  }
});

test("Help Centre renders one live result count per page", () => {
  for (const [name, html] of Object.entries({
    index: guidesIndex(env),
    guide: guidePage("tender_esg", env),
    panel: helpPanel("tender_esg", env),
  })) {
    assert.equal([...html.matchAll(/data-help-count/g)].length, 1, name + " has one result count");
  }
});

test("Help Centre preserves every desk guide block in HTML, panel and Markdown", () => {
  for (const desk of Object.keys(DESKS)) {
    const blocks = guideBlocks(desk, env);
    const page = guidePage(desk, env);
    const panel = helpPanel(desk, env);
    const markdown = guideMarkdown(desk, env);
    for (const block of blocks) {
      if (block.h) {
        assert(page.includes(esc(block.h)), desk + " page heading: " + block.h);
        assert(panel.includes(esc(block.h)), desk + " panel heading: " + block.h);
        assert(markdown.includes(block.h), desk + " Markdown heading: " + block.h);
      }
      const copy = block.p || block.li;
      if (copy) {
        assert(page.includes(esc(copy)), desk + " page copy: " + copy.slice(0, 70));
        assert(panel.includes(esc(copy)), desk + " panel copy: " + copy.slice(0, 70));
        assert(markdown.includes(copy), desk + " Markdown copy: " + copy.slice(0, 70));
      }
    }
    for (const [question, answer] of faqEntries()) {
      assert(page.includes(esc(question)) && page.includes(esc(answer)), desk + " page FAQ: " + question);
      assert(panel.includes(esc(question)) && panel.includes(esc(answer)), desk + " panel FAQ: " + question);
    }
    assert(panel.includes("Portable formats") && !panel.includes("Four portable formats"), desk + " portable-format label matches the five links");
  }
});
