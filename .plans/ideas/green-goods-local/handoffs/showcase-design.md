# Green Goods v3 design review for MAR-59

**Start here next session.** Review the [website](#website), [solar workshop](#solar-workshop) and [Explore](#explore) with the owner before drawing another version. Open each desktop view alongside its phone view. No direction has been selected.

[MAR-59](https://linear.app/green-goods/issue/MAR-59) owns the clickable showcase prototypes under [decision D192](../spec.md#decision-log). This is a design study for [the v3 visual base](../plan.todo.md#alongside-the-visual-base). Choosing a showcase direction leaves wider adoption on the website, App and Hub open.

## What we heard

- Keep people, places and the work itself visible. The first round tried Field Journal, Illustrated World and Living Record. None fully resonated. Set aside the fully illustrated world because it lost too much of the human experience.
- The editorial palette is worth keeping. A pale background may be part of the problem. Test that separately from the placement of photos and labels. The existing [editorial colors](../../../../packages/app/src/styles/editorial.css) include walnut `#2D2118` and linen text `#F5F0E8`.
- A first-time visitor should be able to describe how people organize work, tell their stories and sustain it together. Check whether an opening garden image suggests Green Goods is only for gardening. Community flourishing is the goal.

## Image sources and limits

These mockups test layout. None of the images documents a Green Goods pilot.

- The [solar workshop](../../../../docs/releases/2.0.0/media/README.md) and [gardeners at sunset](https://github.com/greenpill-dev-guild/green-goods/commit/ca396139eb8e926f2e552b78c4457e72ea182d6f) are AI-generated illustrations. The [image ledger](../../../../docs/assets/capture-ledger.json) also identifies the seedling scene as an editorial illustration. Replace these placeholders with community-approved photography before launch. Keep people out of generated imagery.
- Common Ground shows Wings of the Ocean volunteers sorting waste in Mallorca in 2021, an independent project. [Victor Janjić’s original photograph](https://commons.wikimedia.org/wiki/File:Wings_of_the_Ocean_-_Tri_d%C3%A9chets_%C3%A0_Majorque_%282021%29.jpg) and its adaptations here are licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Wikimedia resized the image. These layouts crop it and the Explore views add navigation and graphic overlays. Keep this credit with the comparisons.

## Website

Which opening shows who does the work and makes you want to learn more?

| D · Walnut Record | E · Fieldwork | F · Common Ground |
| --- | --- | --- |
| ![Illustration of hands assembling a solar panel beside a walnut background and two labels](../assets/showcase/walnut-website-375.jpg) | ![People tending beds in a full-screen illustration](../assets/showcase/fieldwork-website-375.jpg) | ![A coastal cleanup, planting and solar work arranged against forest green](../assets/showcase/common-ground-website-375.jpg) |
| ![Desktop · D · Walnut Record](../assets/showcase/walnut-website-1280.jpg) | ![Desktop · E · Fieldwork](../assets/showcase/fieldwork-website-1280.jpg) | ![Desktop · F · Common Ground](../assets/showcase/common-ground-website-1280.jpg) |

- **D** carries Living Record's arch and uses v3 colors to connect a need to work. Check whether the labels explain that relationship or draw attention away from the people.
- **E** gives the image the full page. In the local prototype, switch manually between the garden, workshop and coast. Check the crop and text contrast on each.
- **F** shows several kinds of work together. Check whether the smaller images still tell a story on a phone.

The website studies omit Actions. A public Stories section can follow once communities have stories they agree to share. The example Stories inside Explore serve a different purpose. This study makes no changes to the live website.

## Solar workshop

Read left to right. The first pair changes the palette while keeping the text, crop and labels. The second pair removes the labels and dotted path while keeping walnut. Which change helps you see what people are doing?

| Light with labels | Walnut with labels | Walnut without labels |
| --- | --- | --- |
| ![Light palette with Need and Work labels](../assets/showcase/light-labels-375.jpg) | ![Walnut palette with the same labels](../assets/showcase/walnut-website-375.jpg) | ![Walnut palette with the illustration unobstructed](../assets/showcase/walnut-plain-375.jpg) |
| ![Desktop · Light with labels](../assets/showcase/light-labels-1280.jpg) | ![Desktop · Walnut with labels](../assets/showcase/walnut-website-1280.jpg) | ![Desktop · Walnut without labels](../assets/showcase/walnut-plain-1280.jpg) |

## Explore

Can someone find all three paths at first glance? Check whether the roots make Deep Dive easy to find and whether the controls cover the people in the photo.

| D · Walnut Record | E · Fieldwork | F · Common Ground |
| --- | --- | --- |
| ![Three colored destinations on a walnut landscape with an arched illustration](../assets/showcase/walnut-explore-375.jpg) | ![Three destinations over a full-page community garden illustration](../assets/showcase/fieldwork-explore-375.jpg) | ![A cleanup team between a forest green introduction and roots below](../assets/showcase/common-ground-explore-375.jpg) |
| ![Desktop · D · Walnut Record](../assets/showcase/walnut-explore-1280.jpg) | ![Desktop · E · Fieldwork](../assets/showcase/fieldwork-explore-1280.jpg) | ![Desktop · F · Common Ground](../assets/showcase/common-ground-explore-1280.jpg) |

Keep the full-page landscape and direct access to Discover, Stories and Deep Dive. The website link sits at the bottom right of home. Inside a flow, Exit returns to the landscape. Discover is an 11-slide, self-paced deck of about three to five minutes. Its final slide leads straight to the four Stories. Deep Dive also has four cards.

## Next review

1. Ask which parts of D, E and F feel like Green Goods. A possible next test combines D's walnut with E's photography and uses annotations only where they explain the work. This suggestion still needs the owner's reaction.
2. Have Fable lead the next creative pass and Astra compare each screen at **375 × 667** and **1280 × 800** before advancing. Hold copy and examples steady. Compare the website, Explore home, Discover 6 (one bucket), 9 (reciprocity), 11 (vision), Stories, App Journal and Hub review. Try Evidence and Impact on the shortlist.
3. Hide the logos. Ask what happened, who confirmed it, what stayed private and whether anyone has been paid. Repeat with reduced motion and a missing photo. Check the App and Hub against D141, D165, D176 and D204 in the [decision log](../spec.md#decision-log). Keep V.1 through V.4 open pending their own evidence.
4. Record the owner's choice or remaining question, the weakest screen and what to try next. Decide separately which elements should carry across products.

**Source and limits.** These are static captures from a clean Chromium session (CI Playwright), using images already in the repository. They illustrate possible layouts and make no claims about a pilot. The local `editorial-photo-studies` folder has the full comparison in `Compare-directions.html` and the interactive study in `Green-Goods-directions.html`. The comparisons above work without either file.
