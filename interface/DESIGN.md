# Design guidelines

How the shop page looks and behaves. The page opens inside Claude, so it follows Anthropic's
[design guidelines for apps in Claude](https://claude.com/docs/connectors/building/mcp-apps/design-guidelines).
Values marked with a star (★) are ours; the others come from there.

If something is not covered here, choose the plainest option that follows the pillars.

## Pillars

The first four are Anthropic's, applied to a shop. The last one is ours.

1. **Conversational: one clear step at a time.** Each view asks for one decision and has one main button. The buyer
   never has to learn how the page works.
2. **Contextual: show what matters now.** Ask for a pickup point only when there is a parcel, and for a time only when
   there is a service. Leave out everything the buyer cannot use yet.
3. **Integrated: quiet, like the rest of Claude.** Neutral surfaces, thin borders and plain type. The products bring the
   colour.
4. **Adaptive: works for everyone.** From 320 px wide to full screen, light and dark, by touch, keyboard and screen
   reader.
5. **Honest ★: say what is true.** Show what the shop answers. Say that payment is simulated, that nothing is reserved
   yet, and what went wrong.

## Foundations

### Colour

Neutral colours do almost all the work. A colour is never the only sign of a meaning: words say it too.

| Name | Use | Light | Dark |
| --- | --- | --- | --- |
| Page | Behind everything | `#FAF9F5` | `#141413` |
| Surface | Cards, fields | `#FFFFFF` | `#30302E` |
| Soft surface | Quiet areas inside a card | `#F5F4ED` | `#262624` |
| Text | Headings, body | `#141413` | `#FAF9F5` |
| Quiet text | Captions, details | `#3D3D3A` | `#C2C0B6` |
| Border | Cards, dividers | `#1F1E1D` at 15% | `#DEDCD1` at 15% |
| Strong border ★ | Fields, options, secondary buttons: at least 3 to 1 against what is around them | `#1F1E1D` at 55% | `#DEDCD1` at 55% |
| Main action | Main button, with its text | `#141413`, `#FFFFFF` | `#FAF9F5`, `#141413` |
| Indigo ★ | The shop's own colour: links, the chosen option | `#2F4B8F` | `#A9BBEE` |
| Problem | Refusals and faults: surface, text | `#F7ECEC`, `#7F2C28` | `#602A28`, `#EE8884` |
| Attention | Something to do or to know first | `#F6EEDF`, `#5A4815` | `#483A0F`, `#D1A041` |
| Done | Paid, ready, collected | `#E9F1DC`, `#265B19` | `#1B4614`, `#7AB948` |

- Text always has a contrast of at least 4.5 to 1 with what is behind it. Every pair above does.
- The page defines each of these once, with the same name, as `--page`, `--soft-surface` and so on.
- Do not use Anthropic's orange or logo: this is a shop inside Claude, not a page by Anthropic.

### Type

One family, the system sans-serif. Two weights: regular (400) and emphasized (600).

| Name | Size | Line height | Use |
| --- | --- | --- | --- |
| Title | 28 px | 1.1 | Once per view |
| Heading | 20 px | 1.25 | Cards, products, the total |
| Body | 16 px | 1.4 | Everything else, fields included. Emphasized: labels, buttons, the names in a cart or an order |
| Caption | 14 px | 1.4 | Details that support something else |

- Headings follow the structure of the page and never skip a level, whatever their size.
- Sentence case everywhere. Lines of running text stay under 70 characters.
- Prices, quantities and times use figures of equal width. The purchase code uses the monospace font.

### Space and shape

- **Space ★:** 4, 8, 16, 24 and 40 px. Things that belong together are closer than things that do not.
- **Width ★:** content is at most 1080 px wide, with at least 16 px at each side.
- **Corners:** 8 px for buttons and fields, 12 px for cards.
- **Borders:** 1 px. No shadows: a border is enough.
- **Touch:** everything that can be pressed is at least 44 by 44 px.
- **Focus ★:** a 2 px indigo line, 2 px outside what has the focus.
- **Movement:** none. Nothing on the page moves by itself.

### Pictures ★

Each product has one flat drawing, in indigo, white and at most one other colour, on a soft surface. The stitch pattern
belongs in these drawings only, never behind text or controls. A product without a drawing shows a plain one for its
type. Icons are outlined, in one colour, and always next to words.

| Name | Light | Dark |
| --- | --- | --- |
| Drawing indigo | `#2F4B8F` | `#5B78C2` |
| Drawing white | `#FFFFFF` | `#FFFFFF` |
| Drawing gold, the one other colour | `#D79B22` | `#D79B22` |

The whole drawing also has to be clear at 64 px, because the cart and the order show it that small.

## Words

- Write for a person who has never bought here: "Read the e-book", not "Call get_file".
- A button says what happens: "Add to cart", "Pay €76.90", "Collect parcel". Never "OK" or "Submit".
- A problem says what happened and what to do next. No blame, no codes, no apologies.
- Prices, times, places, notices and refusals come from the shop. Show them as they are: the page never works them out.
  It only writes cents as euros, and counts down the seconds that the shop gives.
- **A refusal of the shop is two texts.** The first says what happened, for people: show it as it is. The second says
  what to do, for AI agents, and names tools: never show it. For a person, the buttons are the next step.
- **An item in an order works the same way.** Its status is shown in the words of the page, with a button or a sentence of
  the page as the next step. The `next_action` of the shop is for AI agents: never show it. For a status that the page
  does not know, it shows only the name of the status, such as "Waiting for print".
- Something that is broken is not a refusal: it is not two texts. Then the page says so in its own words.
- Use the same word for the same thing everywhere: product, cart, order, parcel, purchase code.

## Components

Every component uses only the foundations above. A new one is added here before it is built.

### Actions

| Component | What it is for | Rules |
| --- | --- | --- |
| **Main button** | The one next step of a view or product | Filled. One per view; in the product list and the paid order, one per product or parcel |
| **Secondary button** | Another useful step, such as Change or Copy | Outlined. Never next to a second main button |
| **Quiet button** | A small step back, such as Remove | Looks like a link, but keeps the full touch size |

States of all three: normal, focus, busy, unavailable. While busy, a button keeps its size, says what it is doing
("Paying…") and cannot be pressed again. The other buttons wait too.

- **A press only counts for what it was meant for.** After each change of the page, every button and option ignores
  presses for 0.6 seconds. Otherwise the second click of a double click on "Check out" pays, or one on "Change the cart"
  chooses a pickup point. Drawing the page again without a change does not count as one. An arrow key in an option list
  always counts. Holding Enter down is one press.
- **The name of a button starts with its visible words.** When the page has more buttons with those words, a screen reader
  also hears what it is about: "Add to cart: Sewing Tin".
- **The focus never gets lost.** When the pressed button disappears, the focus goes to what appeared instead.

### Choices and fields

| Component | What it is for | Rules |
| --- | --- | --- |
| **Field** | A quantity or a purchase code | The label is always visible above it. A problem appears right below it. Redrawing the page never replaces the field or changes what is being typed |
| **Option list** | One choice from a few, such as a pickup point | All options visible, never a drop-down menu. The whole row can be pressed. The chosen one has an indigo border and a mark |
| **Time picker** | One free time of a service | Days as headings, times as options below or beside them. Shows the last day listed. As many times in a row as fit with a mark beside them. Pressing a time chooses it at once. The chosen time is repeated in full |

### Content

| Component | What it is for | Rules |
| --- | --- | --- |
| **Top bar** | Moving around | The name of the shop, Products and Cart. After payment only the name: the order is all there is to do |
| **Cart bar** | The way on from the products | At the bottom of the products, from the first product on: the total and a secondary button. Never covers what has the focus |
| **Card** | Groups one subject | Surface, border and 24 px inside, or 16 px on a phone. Never a card inside a card |
| **Product card** | One product to buy | Picture, name, price, type and stock, description, then the action at the bottom. Cards in a row are equally high |
| **Item row** | One product in the cart or the order | Small picture, name, type, quantity and price, then the details of its type, then its actions |
| **Order summary** | The last look before the next step | The total in heading size, the notices, then the main button. A quantity that was typed but not saved is saved first, and the new total is shown before the checkout. When the shop refuses that quantity, the message stands below its field |
| **Status** | How far an item is | A short word on a small coloured surface. Done: In your cart, Paid, Booked, Ready, Collected. Attention: On its way. Soft surface: Sold out, Finished |
| **Purchase code** | The only key to a purchase | The full code, a Copy button and "Save this, it cannot be recovered". Visible from the first product until the end |

### Feedback

| Component | What it is for | Rules |
| --- | --- | --- |
| **Message** | The outcome of what the buyer just did | Next to what was pressed, or below the title when that is gone. Read aloud by screen readers. Problem or attention: when all went well, the page itself shows it. Gone at the next press, whatever is pressed or chosen |
| **Loading** | Waiting for the first answer | Grey shapes in the layout of what is coming. No spinner. After 10 seconds, say what is taking long |
| **Empty** | Nothing here yet, such as an empty cart | One sentence and the button that solves it |
| **No connection** | The shop cannot be reached | A card above the view: what is wrong, how to fix it and a Try again button. What was already on screen stays, and so does the purchase code. Only when somebody else signs in, everything goes and there is no button |

## Views

One view at a time, always in this order. A buyer who comes back lands on the view that fits the purchase.

| View | The one decision | Main button |
| --- | --- | --- |
| Products | What do I want? | Add to cart, or Choose a time |
| Cart | Is this right, and where do I collect it? | Check out |
| Payment | Do I agree with the total and the notices? | Pay, with the amount |
| Receive | What do I do now? | Read, or Collect parcel |

Choosing a time is a step of the Products or the Cart view: it returns to where the buyer was.

The layout is one column. From 720 px ★, products stand two in a row, and from 1000 px three. The order summary then
stands next to the cart or the order.

## Before a change is done

- [ ] Each view has one clear next step.
- [ ] It works at 320, 390, 720 and 1280 px, without scrolling sideways.
- [ ] It reads well in light and in dark.
- [ ] Everything works by keyboard, and the focus is always visible.
- [ ] A double click never does more than one press.
- [ ] No text on screen is meant for an AI agent.
- [ ] Nothing on screen is worked out by the page itself.
