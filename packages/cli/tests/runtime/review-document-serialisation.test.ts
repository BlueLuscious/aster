import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { Collection, Icon } from "@luscious-garden/aster-core";
import {
  AsterCommands,
  type AsterReviewPlan,
} from "../../src/index.js";
import type {
  CatalogueProvider,
} from "../../src/catalogue/contracts/index.js";
import { HtmlContentEscaper } from "../../src/review/runtime/html-content.escaper.js";
import { ReviewDocumentSerialiser } from "../../src/review/runtime/review-document.serialiser.js";
import { createCatalogueProvider } from "./catalogue-provider.fixture.js";

const presentation = Object.freeze({
  defaults: Object.freeze({
    fill: "none" as const,
    stroke: "currentColor" as const,
    strokeWidth: 1.5,
  }),
  overrides: Object.freeze([]),
});

const goldenIcon = Icon.define({
  identity: { variant: "outline", namespace: "testing", name: "golden" },
  viewBox: { minX: 0, minY: 0, width: 24, height: 24 },
  nodes: [
    { kind: "circle", cx: 12, cy: 12, radius: 8 },
    { kind: "line", x1: 6, y1: 12, x2: 18, y2: 12 },
  ],
  metadata: {
    displayName: "Golden",
    tags: ["golden", "testing"],
    rtl: "preserve",
    presentation,
    deprecated: false,
  },
});

const goldenProvider = createCatalogueProvider("testing", {
  icons: [{ definition: goldenIcon, memberships: [] }],
  collections: [],
});

async function plan(
  subject: "icon" | "collection",
  identity: string,
  catalogues: readonly CatalogueProvider[],
): Promise<AsterReviewPlan> {
  const result = await AsterCommands.execute({
    command: "review",
    subject,
    identity,
  }, {
    catalogues,
    productName: "Aster",
    productVersion: "0.0.0",
  });

  assert.equal(result.ok, true);

  if (!result.ok || result.payload.kind !== "review") {
    throw new TypeError("Expected one accepted review plan");
  }

  return result.payload.plan;
}

test("serialises byte-identical self-contained icon evidence", async () => {
  const serialiser = new ReviewDocumentSerialiser();
  const review = await plan("icon", "testing/golden@outline", [goldenProvider]);
  const first = serialiser.serialise(review);
  const second = serialiser.serialise(review);

  assert.equal(first, second);
  assert.equal(first.endsWith("\n"), true);
  assert.equal(first.includes("\r"), false);
  assert.match(first, /^<!doctype html>\n<html lang="en-GB">/u);
  assert.match(first, /<header class="review-header">/u);
  assert.match(first, /<main class="review-main">/u);
  assert.match(first, /Representative palettes/u);
  assert.match(first, /<h3>Size ladder<\/h3>\n<div class="review-size-ladder">/u);
  assert.match(first, /16 px[\s\S]*24 px[\s\S]*32 px[\s\S]*48 px/u);
  assert.match(first, /Regular comparison grid/u);
  assert.match(first, /No safe-area profile is retained/u);
  assert.match(first, /data-rendered-by="Aster"/u);
  assert.doesNotMatch(first, /<script|<link|<img|@import|url\(/u);

  const digest = createHash("sha256").update(first).digest("hex");
  assert.equal(digest, "abf9f7e80d06be21d82d064e7e1083fa28479da65fe798163c629ba3ceb28247");
});

test("serialises collections in canonical navigable order", async () => {
  const alpha = Icon.define({
    ...goldenIcon,
    identity: { variant: "outline", namespace: "testing", name: "alpha" },
    metadata: { ...goldenIcon.metadata, displayName: "Alpha" },
  });
  const zeta = Icon.define({
    ...goldenIcon,
    identity: { variant: "outline", namespace: "testing", name: "zeta" },
    metadata: { ...goldenIcon.metadata, displayName: "Zeta" },
  });
  const collection = Collection.define({
    identity: { namespace: "testing", name: "ordered" },
    icons: { zeta: { outline: zeta }, alpha: { outline: alpha } },
    metadata: { displayName: "Ordered" },
  });
  const provider = createCatalogueProvider("testing", {
    icons: [
      { definition: zeta, memberships: [collection.identity] },
      { definition: alpha, memberships: [collection.identity] },
    ],
    collections: [{ definition: collection }],
  });
  const serialiser = new ReviewDocumentSerialiser();
  const review = await plan("collection", "testing/ordered", [provider]);
  const html = serialiser.serialise(review);
  const positions = [alpha, zeta].map((definition) =>
    html.indexOf(
      `href="#icon-${encodeURIComponent(`testing/${definition.identity.name}@${definition.identity.variant}`)}"`,
    ),
  );

  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(positions, [...positions].sort((left, right) => left - right));
  assert.match(html, /id="contact-sheet"/u);
  assert.match(html, /id="icon-details"/u);
  assert.match(html, /aria-label="Review sections"/u);
});

test("keeps article and heading IDs distinct for variants ending in heading", async () => {
  const outlineHeading = Icon.define({
    ...goldenIcon,
    identity: { ...goldenIcon.identity, variant: "outline-heading" },
    metadata: { ...goldenIcon.metadata, displayName: "Golden Outline Heading" },
  });
  const collection = Collection.define({
    identity: { namespace: "testing", name: "heading-variants" },
    icons: { golden: { outline: goldenIcon, outlineHeading } },
    metadata: { displayName: "Heading Variants" },
  });
  const provider = createCatalogueProvider("testing", {
    icons: collection.members.map((definition) => ({
      definition,
      memberships: [collection.identity],
    })),
    collections: [{ definition: collection }],
  });
  const html = new ReviewDocumentSerialiser().serialise(
    await plan("collection", "testing/heading-variants", [provider]),
  );

  const ids = [...html.matchAll(/\sid="([^"]+)"/gu)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length, "Expected each HTML ID to occur once");

  const links = [...html.matchAll(/<a class="review-contact-card" href="#([^"]+)"/gu)]
    .map(([, target]) => target);
  assert.deepEqual(links, [
    "icon-testing%2Fgolden%40outline",
    "icon-testing%2Fgolden%40outline-heading",
  ]);

  const articles = [...html.matchAll(
    /<article class="review-panel" id="([^"]+)" aria-labelledby="([^"]+)">\n<h3 id="([^"]+)">([^<]+)<\/h3>/gu,
  )];
  assert.deepEqual(articles.map(([, id]) => id), links);
  assert.deepEqual(articles.map(([, , , , title]) => title), [
    goldenIcon.metadata.displayName,
    outlineHeading.metadata.displayName,
  ]);
  for (const [, , labelledBy, headingId] of articles) {
    assert.equal(labelledBy, headingId);
  }
});

test("escapes hostile authored text and explicit attribute contexts", async () => {
  const dangerous = '</title><script>alert("review")</script> & danger';
  const icon = Icon.define({
    identity: { variant: "outline", namespace: "testing", name: "hostile" },
    viewBox: { minX: 0, minY: 0, width: 24, height: 24 },
    nodes: [{
      kind: "path",
      commands: [
        { kind: "move", x: 1, y: 1 },
        { kind: "line", x: 23, y: 23 },
      ],
    }],
    metadata: {
      displayName: dangerous,
      tags: ["safe-tag"],
      rtl: "preserve",
      presentation,
      deprecated: false,
    },
  });
  const collection = Collection.define({
    identity: { namespace: "testing", name: "hostile" },
    icons: { hostile: { outline: icon } },
    metadata: {
      displayName: dangerous,
      description: "<strong>not markup</strong>",
      tags: ["review-escape"],
    },
  });
  const fixture = {
    icons: [{ definition: icon, memberships: [collection.identity] }],
    collections: [{ definition: collection }],
  };
  const provider = createCatalogueProvider("testing", fixture);
  const serialiser = new ReviewDocumentSerialiser();
  const html = serialiser.serialise(
    await plan("collection", "testing/hostile", [provider]),
  );
  const escaper = new HtmlContentEscaper();

  assert.doesNotMatch(html, /<script>alert/u);
  assert.doesNotMatch(html, /<strong>not markup<\/strong>/u);
  assert.match(
    html,
    /&lt;\/title&gt;&lt;script&gt;alert\("review"\)&lt;\/script&gt; &amp; danger/u,
  );
  assert.match(html, /&lt;strong&gt;not markup&lt;\/strong&gt;/u);
  assert.equal(
    escaper.attribute(`&<>"'`),
    "&amp;&lt;&gt;&quot;&#39;",
  );
});

test("renders an explicit empty collection state", async () => {
  const collection = Collection.define({
    identity: { namespace: "testing", name: "empty" },
    icons: {},
    metadata: { displayName: "Empty" },
  });
  const provider = createCatalogueProvider("testing", {
    icons: [],
    collections: [{ definition: collection }],
  });
  const html = new ReviewDocumentSerialiser().serialise(
    await plan("collection", "testing/empty", [provider]),
  );

  assert.match(html, /This collection contains no icons\./u);
  assert.doesNotMatch(html, /id="icon-details"/u);
});
