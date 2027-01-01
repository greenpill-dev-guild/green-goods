import designTokens from "../src/styles/design-md.generated.json";
import { create } from "storybook/theming/create";

export default create({
  base: "light",

  brandTitle: "Green Goods Component Library",
  brandUrl: "https://design.greengoods.app/",
  brandImage: "green-goods-logo.png", // From staticDirs; relative for standalone deploys
  brandTarget: "_self",

  // Warm Earth public-browser dialect
  colorPrimary: designTokens.colors["tertiary"], // Accent green
  colorSecondary: designTokens.colors["tertiary-action"], // Contrast-safe action green

  appBg: designTokens.colors["neutral"],
  appContentBg: designTokens.colors["neutral"],
  appBorderColor: designTokens.colors["secondary-inverse"],
  appBorderRadius: 8,

  fontBase: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
  fontCode: "monospace",

  textColor: designTokens.colors["primary"],
  textInverseColor: designTokens.colors["primary-inverse"],
  textMutedColor: designTokens.colors["secondary"],

  barTextColor: designTokens.colors["secondary"],
  barSelectedColor: designTokens.colors["tertiary-action"],
  barHoverColor: designTokens.colors["tertiary-action-hover"],
  barBg: designTokens.colors["neutral"],

  inputBg: designTokens.colors["primary-inverse"],
  inputBorder: designTokens.colors["secondary-inverse"],
  inputTextColor: designTokens.colors["primary"],
  inputBorderRadius: 6,
});
