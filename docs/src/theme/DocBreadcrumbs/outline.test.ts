import assert from "node:assert/strict";
import {describe, test} from "node:test";

import {
  findGuideOutline,
  findGuideOutlineFromSidebars,
  normalizeRoutePath,
  type SidebarItem,
} from "./outline";

const SAMPLE_SIDEBAR: SidebarItem[] = [
  {type: "link", label: "Welcome to Green Goods", href: "/", docId: "community/welcome"},
  {type: "link", label: "How It Works", href: "/community/how-it-works", docId: "community/how-it-works"},
  {
    type: "category",
    label: "Gardener",
    href: "/community/gardener-guide/",
    items: [
      {
        type: "link",
        label: "Install and Update",
        href: "/community/gardener-guide/installing-and-updating",
        docId: "community/gardener-guide/installing-and-updating",
      },
      {
        type: "link",
        label: "Join a Garden",
        href: "/community/gardener-guide/joining-a-garden",
        docId: "community/gardener-guide/joining-a-garden",
      },
      {
        type: "link",
        label: "Submit Work",
        href: "/community/gardener-guide/uploading-your-work",
        docId: "community/gardener-guide/uploading-your-work",
      },
    ],
  },
  {
    type: "category",
    label: "Steward",
    href: "/community/steward-guide/",
    items: [
      {
        type: "link",
        label: "Manage Members",
        href: "/community/steward-guide/managing-members",
        docId: "community/steward-guide/managing-members",
      },
      {
        // Mirrors a Docusaurus 3.10+ `type: 'ref'` sidebar entry, which still carries `docId`.
        type: "link",
        label: "Make an Initial Assessment",
        href: "/community/evaluator-guide/making-an-assessment",
        docId: "community/evaluator-guide/making-an-assessment",
      },
      {
        type: "link",
        label: "Review Work",
        href: "/community/steward-guide/reviewing-work",
        docId: "community/steward-guide/reviewing-work",
      },
    ],
  },
  {
    type: "category",
    label: "Evaluator",
    href: "/community/evaluator-guide/",
    items: [
      {
        type: "link",
        label: "Make an Initial Assessment",
        href: "/community/evaluator-guide/making-an-assessment",
        docId: "community/evaluator-guide/making-an-assessment",
      },
    ],
  },
  {
    type: "category",
    label: "Brand",
    items: [
      {type: "link", label: "Voice", href: "/reference/brand-voice", docId: "reference/brand-voice"},
      {type: "link", label: "Kit", href: "/brand-kit", docId: "reference/brand"},
    ],
  },
];

describe("findGuideOutline", () => {
  test("returns null for standalone top-level pages outside categories", () => {
    assert.equal(findGuideOutline(SAMPLE_SIDEBAR, "/"), null);
    assert.equal(findGuideOutline(SAMPLE_SIDEBAR, "/community/how-it-works"), null);
  });

  test("returns the full guide outline with overview marked current on the guide index", () => {
    const outline = findGuideOutline(SAMPLE_SIDEBAR, "/community/gardener-guide");
    assert.ok(outline);
    assert.equal(outline.label, "Gardener");
    assert.equal(outline.currentPosition, 1);
    assert.equal(outline.totalPages, 4);
    assert.deepEqual(
      outline.entries.map((entry) => ({label: entry.label, isCurrent: entry.isCurrent})),
      [
        {label: "Gardener overview", isCurrent: true},
        {label: "Install and Update", isCurrent: false},
        {label: "Join a Garden", isCurrent: false},
        {label: "Submit Work", isCurrent: false},
      ],
    );
  });

  test("highlights the active subpage and tracks its position within the guide", () => {
    const outline = findGuideOutline(SAMPLE_SIDEBAR, "/community/gardener-guide/joining-a-garden/");
    assert.ok(outline);
    assert.equal(outline.label, "Gardener");
    assert.equal(outline.currentPosition, 3);
    assert.equal(outline.totalPages, 4);
    assert.equal(outline.entries[2]?.label, "Join a Garden");
    assert.equal(outline.entries[2]?.isCurrent, true);
  });

  test("keeps cross-guide ref links clickable in Steward without stealing Evaluator ownership", () => {
    const evaluatorOutline = findGuideOutline(
      SAMPLE_SIDEBAR,
      "/community/evaluator-guide/making-an-assessment",
    );
    assert.ok(evaluatorOutline);
    assert.equal(evaluatorOutline.label, "Evaluator");
    assert.equal(evaluatorOutline.currentPosition, 2);
    assert.equal(evaluatorOutline.totalPages, 2);

    const stewardOutline = findGuideOutline(SAMPLE_SIDEBAR, "/community/steward-guide/reviewing-work");
    assert.ok(stewardOutline);
    assert.equal(stewardOutline.label, "Steward");
    assert.equal(stewardOutline.currentPosition, 4);
    assert.equal(stewardOutline.totalPages, 4);
    assert.equal(stewardOutline.entries[2]?.label, "Make an Initial Assessment");
    assert.equal(stewardOutline.entries[2]?.href, "/community/evaluator-guide/making-an-assessment");
  });

  test("omits an overview entry when a category has no index href", () => {
    const brandOutline = findGuideOutline(SAMPLE_SIDEBAR, "/brand-kit");
    assert.ok(brandOutline);
    assert.equal(brandOutline.label, "Brand");
    assert.equal(brandOutline.currentPosition, 2);
    assert.equal(brandOutline.totalPages, 2);
    assert.deepEqual(
      brandOutline.entries.map((entry) => entry.label),
      ["Voice", "Kit"],
    );
  });

  test("hides unlisted subpages unless currently active", () => {
    const sidebar: SidebarItem[] = [
      {
        type: "category",
        label: "Guide",
        href: "/guide",
        items: [
          {type: "link", label: "Visible", href: "/guide/visible", docId: "guide/visible"},
          {type: "link", label: "Hidden", href: "/guide/hidden", docId: "guide/hidden", unlisted: true},
        ],
      },
    ];

    const onVisible = findGuideOutline(sidebar, "/guide/visible");
    assert.ok(onVisible);
    assert.deepEqual(
      onVisible.entries.map((entry) => entry.label),
      ["Guide overview", "Visible"],
    );

    const onHidden = findGuideOutline(sidebar, "/guide/hidden");
    assert.ok(onHidden);
    assert.deepEqual(
      onHidden.entries.map((entry) => entry.label),
      ["Guide overview", "Visible", "Hidden"],
    );
    assert.equal(onHidden.currentPosition, 3);
  });

  test("supports nested subcategories and resolves the outermost guide", () => {
    const nestedSidebar: SidebarItem[] = [
      {
        type: "category",
        label: "Gardener",
        href: "/community/gardener-guide/",
        items: [
          {
            type: "category",
            label: "Promises",
            items: [
              {
                type: "link",
                label: "Make a Promise",
                href: "/community/gardener-guide/make-a-promise",
                docId: "community/gardener-guide/commitments",
              },
              {
                type: "link",
                label: "Keep a Promise",
                href: "/community/gardener-guide/keep-a-promise",
                docId: "community/gardener-guide/keep-a-promise",
              },
            ],
          },
        ],
      },
    ];

    const outline = findGuideOutline(nestedSidebar, "/community/gardener-guide/keep-a-promise");
    assert.ok(outline);
    assert.equal(outline.label, "Gardener");
    assert.equal(outline.totalPages, 3);
    assert.equal(outline.currentPosition, 3);
    assert.equal(outline.entries[1]?.label, "Promises");
    assert.equal(outline.entries[1]?.children?.[1]?.isCurrent, true);
  });

  test("normalizes trailing slashes, query strings, and hashes", () => {
    assert.equal(normalizeRoutePath("/community/gardener-guide/?foo=1#promises"), "/community/gardener-guide");
    assert.equal(normalizeRoutePath("/"), "/");
  });

  test("resolves the owning guide across multiple sidebars", () => {
    const buildersSidebar: SidebarItem[] = [
      {
        type: "category",
        label: "Architecture",
        href: "/builders/architecture",
        items: [
          {
            type: "link",
            label: "Personas and Surfaces",
            href: "/builders/architecture/personas",
            docId: "builders/architecture/personas",
          },
        ],
      },
    ];

    const sidebars = {
      communitySidebar: SAMPLE_SIDEBAR,
      buildersSidebar,
    };

    const communityOutline = findGuideOutlineFromSidebars(sidebars, "/community/gardener-guide/joining-a-garden");
    assert.equal(communityOutline?.label, "Gardener");

    const buildersOutline = findGuideOutlineFromSidebars(sidebars, "/builders/architecture/personas");
    assert.equal(buildersOutline?.label, "Architecture");
    assert.equal(buildersOutline?.currentPosition, 2);

    assert.equal(findGuideOutlineFromSidebars(sidebars, "/"), null);
    assert.equal(findGuideOutlineFromSidebars(null, "/community/gardener-guide/"), null);
  });
});
