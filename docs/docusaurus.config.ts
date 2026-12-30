import {themes as prismThemes} from 'prism-react-renderer';
import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import contentElements from './plugins/content-elements.mjs';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

// Code blocks sit on the DesignMD `code-surface` colors (docs/DESIGN.md) rather
// than the stock Prism theme grounds, so dark code blocks stay on the warm
// neutral ladder instead of Dracula's cold #282A36.
const prismLight = {
  ...prismThemes.github,
  plain: {...prismThemes.github.plain, backgroundColor: '#F5F5F5'},
};
const prismDark = {
  ...prismThemes.dracula,
  plain: {...prismThemes.dracula.plain, backgroundColor: '#292929'},
};

// The brand voice descriptor (docs/docs/reference/brand-voice.mdx, section 1). The
// tagline and the footer carry the same sentence.
const descriptor =
  'Green Goods helps communities name their needs, make promises, document and review regenerative work, and turn the record into support.';

const config: Config = {
  title: 'Green Goods Documentation',
  tagline: descriptor,
  favicon: 'img/favicon.ico', // Canonical Brand kit favicon at the established public URL

  // Future flags, see https://docusaurus.io/docs/api/docusaurus-config#future
  future: {
    v4: {
      removeLegacyPostBuildHeadAttribute: true,
      useCssCascadeLayers: true,
      siteStorageNamespacing: false,
      fasterByDefault: true,
      mdx1CompatDisabledByDefault: false,
    },
  },

  // Canonical production URL. Vercel owns deployment and the custom domain.
  url: 'https://docs.greengoods.app',
  baseUrl: '/',
  trailingSlash: false,

  onBrokenLinks: 'throw',

  clientModules: [
    './src/clientModules/mermaidExpand.ts',
    './src/clientModules/searchResultFocus.ts',
  ],

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          path: 'docs',
          routeBasePath: '/', // Docs at root URL
          sidebarPath: './sidebars.ts',
          beforeDefaultRemarkPlugins: [contentElements],
          editUrl:
            'https://github.com/greenpill-dev-guild/green-goods/edit/main/docs/',
        },
        blog: false, // Using external Paragraph blog
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  plugins: [
    // Publishes llms.txt plus a Markdown twin of every page for agents.
    './plugins/llms-twins.mjs',
    [
      '@docusaurus/plugin-client-redirects',
      {
        redirects: [
          {from: ['/community/gardener-guide/commitments'], to: '/community/gardener-guide#promises'},
          {from: ['/community/steward-guide/commitment-pooling'], to: '/community/steward-guide#promises'},
          {from: ['/community/green-goods-claims'], to: '/community/how-it-works'},
          {from: ['/reference/product-history'], to: 'https://github.com/greenpill-dev-guild/green-goods/releases'},
          // The old sidebar generated these category landings; each section now has a real page.
          {from: ['/category/user-journeys'], to: '/builders/architecture/anatomy'},
          {from: ['/category/packages-and-apis'], to: '/builders/packages'},
          {from: ['/category/product-specifications'], to: '/builders/reference/economics-explorer'},
          {from: ['/category/integrations'], to: '/builders/integrations'},
          {from: ['/category/agentic-development'], to: '/builders/agentic'},
          {from: ['/category/testing', '/category/quality-assurance'], to: '/builders/testing'},
          {from: ['/category/build-ci-and-deployments'], to: '/builders/quality/gh-actions'},
          {from: ['/builders/deployments/gh-actions'], to: '/builders/quality/gh-actions'},
          {from: ['/builders/deployments/status'], to: '/builders/reference/deployments'},
          {from: ['/builders/specs/revenue-explorer'], to: '/builders/reference/economics-explorer'},
          {from: ['/reference/design-research'], to: '/builders/architecture/design'},
          {
            from: [
              '/builders/testing/forge',
              '/builders/testing/playwright',
              '/builders/testing/vitest',
              '/builders/testing/storybook',
            ],
            to: '/builders/testing',
          },
          {
            from: ['/builders/architecture/erd', '/builders/architecture/sequence-diagrams'],
            to: '/builders/architecture/data-model',
          },
          {from: ['/builders/integrations/entity-matrix'], to: '/builders/architecture/entity-matrix'},
          {from: ['/builders/integrations/overview'], to: '/builders/integrations'},
          {
            from: [
              '/builders/journeys/onboarding',
              '/builders/journeys/work-submission',
              '/builders/journeys/evaluation',
              '/builders/journeys/funding',
            ],
            to: '/builders/architecture/anatomy',
          },
          {
            from: ['/builders/journeys/persona-surfaces', '/builders/reference/persona-surfaces'],
            to: '/builders/architecture/personas',
          },
          {from: ['/builders/env-management'], to: '/builders/getting-started'},
          {
            from: [
              '/builders/ethereum-alignment',
              '/builders/architecture/local-vs-global',
              '/builders/architecture/modular-approach',
            ],
            to: '/builders/architecture',
          },
          {
            from: [
              '/welcome/quickstart-gardener',
              '/gardeners/logging-work',
              '/welcome/why-green-goods',
              '/welcome/who-is-it-for',
              '/welcome/what-you-can-do',
            ],
            to: '/community/gardener-guide/joining-a-garden',
          },
          {
            from: ['/gardeners/tracking-contributions'],
            to: '/community/gardener-guide/track-status-and-attestations',
          },
          {from: ['/gardeners/best-practices'], to: '/community/gardener-guide/uploading-your-work'},
          {
            from: ['/welcome/quickstart-operator', '/operators/managing-gardens'],
            to: '/community/steward-guide/creating-a-garden',
          },
          {from: ['/operators/managing-actions'], to: '/community/steward-guide/managing-actions'},
          {from: ['/operators/reviewing-work'], to: '/community/steward-guide/reviewing-work'},
          {from: ['/operators/reporting-impact'], to: '/community/steward-guide/creating-impact-certificates'},
          {from: ['/welcome/quickstart-evaluator'], to: '/community/evaluator-guide'},
          {from: ['/evaluators/accessing-data'], to: '/community/how-it-works'},
          {from: ['/evaluators/exploring-gardens'], to: '/community/how-it-works'},
          {
            from: ['/evaluators/using-attestation-data'],
            to: '/builders/integrations/eas',
          },
          {
            from: ['/evaluators/external-frameworks'],
            to: '/community/evaluator-guide/making-an-assessment',
          },
          {
            from: [
              '/welcome/quickstart-developer',
              '/developer',
              '/developer/index',
              '/developer/installation',
              '/developer/contributing',
              '/developer/client',
              '/developer/admin',
              '/developer/shared',
            ],
            to: '/builders/getting-started',
          },
          {from: ['/developer/architecture', '/developer/diagrams'], to: '/builders/architecture'},
          {
            from: [
              '/developer/contracts',
              '/developer/hypercerts',
              '/developer/error-handling',
              '/developer/gardener-accounts',
              '/developer/theming',
            ],
            to: '/builders/getting-started',
          },
          {
            from: [
              '/developer/indexer',
              '/developer/ipfs-deployment',
              '/developer/karma-gap',
              '/developer/n8n-automation',
              '/developer/n8n-story-workflow',
              '/developer/claude-agent-teams',
              '/developer/cursor-workflows',
              '/developer/auto-translation-flow',
              '/developer/translation-troubleshooting',
            ],
            to: '/builders/integrations',
          },
          {
            from: [
              '/developer/docs-deployment',
              '/developer/monitoring',
              '/developer/contracts-handbook',
            ],
            to: '/builders/reference/deployments',
          },
          {from: ['/developer/testing'], to: '/builders/testing'},
          {from: ['/developer/docs-contributing'], to: '/builders/how-to-contribute'},
          {from: ['/developer/api-reference'], to: '/builders/packages/api-index'},
          {
            from: ['/developer/claude-mcp-workflows', '/developer/agent'],
            to: '/builders/agentic/mcp-guide',
          },
          {
            from: [
              '/concepts/roles',
              '/concepts/gardens-and-work',
            ],
            to: '/community/gardener-guide/joining-a-garden',
          },
          {
            from: ['/concepts/mdr-workflow'],
            to: '/community/gardener-guide/uploading-your-work',
          },
          {
            from: ['/concepts/attestations'],
            to: '/community/how-it-works',
          },
          {
            from: ['/concepts/hypercerts'],
            to: '/community/steward-guide/creating-impact-certificates',
          },
          {
            from: ['/features/overview', '/features/core-features'],
            to: '/',
          },
          {
            from: ['/community/welcome'],
            to: '/',
          },
          {
            from: ['/community/green-goods-claims.generated'],
            to: '/community/how-it-works',
          },
          {
            from: ['/reference/ontology.generated'],
            to: '/reference/ontology',
          },
          {
            from: [
              '/community/what-is-a-garden',
              '/community/making-assessments',
              '/community/taking-action',
              '/community/work-submissions',
              '/community/documenting-impact',
              '/community/impact-to-funding',
            ],
            to: '/',
          },
          {
            from: [
              '/community/how-it-works/mdr-workflow',
              '/community/how-it-works/frictionless-onboarding',
              '/community/how-it-works/pwa-experience',
              '/community/how-it-works/work-logging',
              '/community/how-it-works/automated-reporting',
              '/community/how-it-works/onchain-verification',
              '/community/how-it-works/localization',
            ],
            to: '/community/how-it-works',
          },
          {
            from: [
              '/community/why-we-build/vision-and-goals',
              '/community/why-we-build/regen-stack',
            ],
            to: '/community/why-we-build',
          },
          {
            from: ['/features/architecture'],
            to: '/builders/architecture',
          },
          {
            from: [
              '/specs',
              '/specs/index',
              '/specs/action-registry-v1',
              '/specs/cookie-jar',
              '/specs/cookie-jar/index',
              '/specs/ens',
              '/specs/ens/index',
              '/specs/gardens',
              '/specs/gardens/gardens-overview',
              '/specs/hypercerts',
              '/specs/hypercerts/index',
              '/specs/juicebox',
              '/specs/juicebox/index',
              '/specs/octant',
              '/specs/octant/octant-overview',
              '/specs/yield-splitting',
              '/specs/yield-splitting/index',
            ],
            to: '/builders/getting-started',
          },
          {
            from: [
              '/prd',
              '/prd/index',
              '/prd/green-goods-v1',
              '/developers/reference/prd',
              '/developers/reference/specs',
              '/developers/reference/legacy',
            ],
            to: '/builders/getting-started',
          },

          // === Docs restructuring redirects (v1.1 consolidation) ===

          // developers/ → builders/
          {from: ['/developers/getting-started'], to: '/builders/getting-started'},
          {from: ['/developers/architecture'], to: '/builders/architecture'},
          {from: ['/developers/integrations'], to: '/builders/integrations'},
          {from: ['/developers/build-patterns', '/builders/build-patterns'], to: '/builders/getting-started'},
          {from: ['/developers/operations', '/builders/operations'], to: '/builders/getting-started'},
          {from: ['/developers/reference'], to: '/builders/getting-started'},
          {from: ['/developers/reference/entity-matrix'], to: '/builders/architecture/entity-matrix'},
          {from: ['/developers/reference/api-index'], to: '/builders/packages/api-index'},
          {from: ['/developers/reference/docs-writing-guide'], to: '/builders/how-to-contribute'},
          {from: ['/developers/reference/deployment-indexer-status'], to: '/builders/reference/deployments'},
          {from: ['/developers/reference/agent-mcp-guide'], to: '/builders/agentic/mcp-guide'},
          {from: ['/developers/reference/docs-frontmatter-contract'], to: '/builders/how-to-contribute'},
          {
            from: ['/builders/deployments/admin-deploy', '/builders/packages/admin'],
            to: '/builders/packages/hub',
          },
          {
            from: ['/builders/deployments/agent-deploy'],
            to: '/builders/packages/agent',
          },
          {
            from: ['/builders/deployments/client-deploy', '/builders/packages/client'],
            to: '/builders/packages/app',
          },
          {
            from: ['/builders/deployments/contracts-deploy'],
            to: '/builders/packages/contracts',
          },
          {
            from: ['/builders/deployments/indexer-deploy'],
            to: '/builders/packages/indexer',
          },

          // Retired research links open the exact archived source instead of a public history summary.
          {from: ['/builders/specs/v0-1'], to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/v0-1.mdx'},
          {from: ['/builders/specs/v0-4'], to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/v0-4.mdx'},
          {from: ['/builders/specs/v1-0'], to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/v1-0.mdx'},
          {
            from: ['/builders/specs/did-ethr-modernization-proposal-2026-03'],
            to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/did-ethr-modernization-proposal-2026-03.md',
          },
          {from: ['/builders/specs/greenwill-badging-impact-framework-2026-03'], to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/greenwill-badging-impact-framework-2026-03.md'},
          {from: ['/builders/specs/greenwill-gif-analysis-2026-03'], to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/greenwill-gif-analysis-2026-03.md'},
          {from: ['/builders/specs/greenwill-gif-evaluation-plan-2026-03'], to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/greenwill-gif-evaluation-plan-2026-03.md'},
          {from: ['/builders/specs/greenwill-gif-implementation-spec-2026-03'], to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/greenwill-gif-implementation-spec-2026-03.md'},
          {from: ['/builders/specs/greenwill-gif-one-pager-2026-03'], to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/greenwill-gif-one-pager-2026-03.md'},
          {
            from: ['/builders/specs/opencred-vc-login-for-geographic-garden-access-2026-03'],
            to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/opencred-vc-login-for-geographic-garden-access-2026-03.md',
          },
          {
            from: ['/builders/specs/passkey-server-hardening-and-recovery-ready-auth-2026-03'],
            to: 'https://github.com/greenpill-dev-guild/green-goods/blob/v1.1.0/docs/docs/builders/specs/passkey-server-hardening-and-recovery-ready-auth-2026-03.md',
          },

          // concepts/ → community pillar pages
          {from: ['/concepts/impact-model'], to: '/community/how-it-works'},
          {from: ['/concepts/strategy-and-goals'], to: '/community/why-we-build'},
          {from: ['/concepts/mission-and-values'], to: '/community/why-we-build'},
          {from: ['/concepts/communities'], to: '/'},

          // Operator Guide was renamed to Steward Guide; the old URLs are live links.
          {from: ['/community/operator-guide/cookie-jars'], to: '/community/steward-guide/funding-and-governance'},
          {from: ['/community/operator-guide/creating-a-garden'], to: '/community/steward-guide/creating-a-garden'},
          {from: ['/community/operator-guide/creating-impact-certificates'], to: '/community/steward-guide/creating-impact-certificates'},
          {from: ['/community/operator-guide/earning-recognition'], to: '/community/steward-guide/creating-impact-certificates'},
          {from: ['/community/operator-guide'], to: '/community/steward-guide'},
          {from: ['/community/operator-guide/making-an-assessment'], to: '/community/evaluator-guide/making-an-assessment'},
          {from: ['/community/operator-guide/managing-actions'], to: '/community/steward-guide/managing-actions'},
          {from: ['/community/operator-guide/managing-certificates'], to: '/community/steward-guide/creating-impact-certificates'},
          {from: ['/community/operator-guide/managing-endowments'], to: '/community/steward-guide/funding-and-governance'},
          {from: ['/community/operator-guide/managing-governance'], to: '/community/steward-guide/funding-and-governance'},
          {from: ['/community/operator-guide/managing-payouts'], to: '/community/steward-guide/funding-and-governance'},
          {from: ['/community/operator-guide/reporting-and-gap'], to: '/community/evaluator-guide/making-an-assessment'},
          {from: ['/community/operator-guide/reviewing-work'], to: '/community/steward-guide/reviewing-work'},
          // operator/ → community/steward-guide/
          {from: ['/operator/create-garden'], to: '/community/steward-guide/creating-a-garden'},
          {from: ['/operator/create-assessments'], to: '/community/evaluator-guide/making-an-assessment'},
          {from: ['/operator/review-work'], to: '/community/steward-guide/reviewing-work'},
          {from: ['/operator/mint-and-list-hypercerts'], to: '/community/steward-guide/creating-impact-certificates'},
          {from: ['/operator/vaults-and-treasury'], to: '/community/steward-guide/funding-and-governance'},
          {from: ['/operator/conviction-and-signal-pools'], to: '/community/steward-guide/funding-and-governance'},
          {from: ['/operator/get-started-and-roles'], to: '/community/steward-guide/creating-a-garden'},
          {from: ['/operator/manage-actions'], to: '/community/steward-guide/managing-actions'},
          {from: ['/operator/reporting-and-gap'], to: '/community/evaluator-guide/making-an-assessment'},
          {from: ['/operator/cookie-jars'], to: '/community/steward-guide/funding-and-governance'},

          // gardener/ → community/gardener-guide/
          {from: ['/gardener/submit-work-mdr'], to: '/community/gardener-guide/uploading-your-work'},
          {from: ['/gardener/get-started'], to: '/community/gardener-guide/joining-a-garden'},
          {from: ['/gardener/common-errors'], to: '/community/gardener-guide/recovery-and-sync'},
          {from: ['/gardener/offline-sync-and-drafts'], to: '/community/gardener-guide/recovery-and-sync'},
          {from: ['/gardener/track-status-and-attestations'], to: '/community/gardener-guide/track-status-and-attestations'},

          // evaluator/ legacy routes: the role and assessments resolve to the Evaluator guide,
          // data access to the builder pages.
          {from: ['/evaluator/verify-attestation-chains'], to: '/builders/integrations/eas'},
          {from: ['/evaluator/get-started'], to: '/community/evaluator-guide'},
          {from: ['/evaluator/cross-framework-mapping'], to: '/community/evaluator-guide/making-an-assessment'},
          {from: ['/evaluator/export-and-analysis'], to: '/community/evaluator-guide/making-an-assessment'},
          {from: ['/evaluator/query-eas'], to: '/builders/integrations/eas'},
          {from: ['/evaluator/query-indexer'], to: '/builders/packages/api-index'},
          {from: ['/builders/glossary'], to: '/glossary'},
          // The FAQ moved to the top level, and Make an Assessment to the Evaluator guide.
          {from: ['/reference/faq'], to: '/faq'},
          {
            from: ['/community/steward-guide/making-an-assessment'],
            to: '/community/evaluator-guide/making-an-assessment',
          },
          {from: ['/reference/changelog'], to: 'https://github.com/greenpill-dev-guild/green-goods/releases'},
          {
            from: ['/reference/regenerative-design-framework'],
            to: '/builders/architecture/design#sources',
          },
          {
            from: ['/reference/regenerative-design-principles'],
            to: '/builders/architecture/design#seven-principles',
          },
          {
            from: [
              '/community/gardener-guide/common-errors',
              '/community/gardener-guide/offline-sync-and-drafts',
            ],
            to: '/community/gardener-guide/recovery-and-sync',
          },
          {
            from: [
              '/community/gardener-guide/earning-badges',
              '/community/gardener-guide/garden-payouts',
              '/community/gardener-guide/voting-governance',
            ],
            to: '/community/how-it-works',
          },
          {
            from: [
              '/community/steward-guide/cookie-jars',
              '/community/steward-guide/managing-endowments',
              '/community/steward-guide/managing-governance',
              '/community/steward-guide/managing-payouts',
            ],
            to: '/community/steward-guide/funding-and-governance',
          },
          {
            from: [
              '/community/steward-guide/earning-recognition',
              '/community/steward-guide/managing-certificates',
            ],
            to: '/community/steward-guide/creating-impact-certificates',
          },
          {
            from: ['/community/steward-guide/reporting-and-gap'],
            to: '/community/evaluator-guide/making-an-assessment',
          },
          {
            from: [
              '/community/funder-guide/getting-started',
              '/community/funder-guide/vaults-and-hypercerts',
            ],
            to: '/community/funder-guide',
          },
          {
            from: ['/community/funder-guide/earning-recognition'],
            to: '/community/how-it-works',
          },
          {
            from: [
              '/community/evaluator-guide/joining-a-garden',
              '/community/evaluator-guide/making-assessments',
              '/community/evaluator-guide/cross-framework-mapping',
              '/community/evaluator-guide/export-and-analysis',
            ],
            to: '/community/evaluator-guide/making-an-assessment',
          },
          {
            from: ['/community/evaluator-guide/query-eas'],
            to: '/builders/integrations/eas',
          },
          {
            from: [
              '/community/evaluator-guide/query-indexer',
              '/community/evaluator-guide/reporting-analytics',
            ],
            to: '/builders/packages/api-index',
          },
          {
            from: ['/community/evaluator-guide/evaluating-certificates'],
            to: '/community/steward-guide/creating-impact-certificates',
          },
          {
            from: ['/community/community-member-guide/getting-involved'],
            to: '/community/how-it-works',
          },
          {
            from: ['/community/community-member-guide/conviction-voting'],
            to: '/community/steward-guide/funding-and-governance',
          },
        ],
      },
    ],
  ],

  // Enable Mermaid diagrams
  markdown: {
    mermaid: true,
  },
  themes: [
    '@docusaurus/theme-mermaid',
    [
      require.resolve('@easyops-cn/docusaurus-search-local'),
      {
        hashed: true,
        language: ['en'],
        // The docs preset publishes at `/`; the search plugin defaults to `/docs`.
        // Keep these aligned so postBuild indexes every live documentation route.
        docsRouteBasePath: '/',
        highlightSearchTermsOnTargetPage: true,
        explicitSearchResultPath: true,
      },
    ],
  ],

  themeConfig: {
    // Social card for link previews (Twitter, Telegram, etc.)
    image: 'img/social/green-goods-docs.webp',
    colorMode: {
      respectPrefersColorScheme: true,
    },
    // Colors live in src/theme/Mermaid/palettes.ts, one palette per color mode. The two theme
    // names here only tell the swizzled component which mode is active; it renders both modes
    // on mermaid's `base` theme with the matching palette.
    mermaid: {
      theme: {
        light: 'base',
        dark: 'dark',
      },
    },
    navbar: {
      title: 'Green Goods',
      logo: {
        alt: 'Green Goods Logo',
        src: 'img/green-goods-logo.png',
        srcDark: 'img/green-goods-logo.png', // Canonical dark green in both modes
        style: { height: '32px', width: 'auto' }, // Preserve aspect ratio (819x464 = 1.76:1)
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'communitySidebar',
          position: 'left',
          label: 'Community',
        },
        {
          type: 'docSidebar',
          sidebarId: 'buildersSidebar',
          position: 'left',
          label: 'Builders',
        },
        {
          href: 'https://greengoods.app',
          label: 'App',
          position: 'right',
        },
        {
          href: 'https://admin.greengoods.app',
          label: 'Hub',
          position: 'right',
        },
      ],
    },
    footer: {
      // Four links per column; the footer shares the page background in both color modes and
      // carries no logo, so only its top border sets it apart from the content.
      style: 'light',
      links: [
        {
          title: 'Community',
          items: [
            { label: 'How It Works', to: '/community/how-it-works' },
            { label: 'Gardener Guide', to: '/community/gardener-guide/' },
            { label: 'Steward Guide', to: '/community/steward-guide/' },
            { label: 'Funder Guide', to: '/community/funder-guide/' },
          ],
        },
        {
          title: 'Builders',
          items: [
            { label: 'Getting Started', to: '/builders/getting-started' },
            { label: 'Architecture', to: '/builders/architecture' },
            { label: 'Integrations', to: '/builders/integrations' },
            { label: 'First Contribution', to: '/builders/how-to-contribute' },
          ],
        },
        {
          title: 'Connect',
          items: [
            { label: 'X (Twitter)', href: 'https://x.com/greengoodsapp' },
            { label: 'LinkedIn', href: 'https://www.linkedin.com/company/greengoodsapp/' },
            { label: 'GitHub', href: 'https://github.com/greenpill-dev-guild/green-goods' },
          ],
        },
        {
          title: 'Resources',
          items: [
            { label: 'FAQ', to: '/faq' },
            { label: 'Glossary', to: '/glossary' },
            { label: 'Brand Kit', to: '/brand-kit' },
            { label: 'Credits', to: '/reference/credits' },
          ],
        },
      ],
      copyright: `${descriptor}<br/>Copyright © ${new Date().getFullYear()} Green Goods.`,
    },
    prism: {
      theme: prismLight,
      darkTheme: prismDark,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
