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
| Strong border | Fields, secondary buttons | `#1F1E1D` at 40% | `#DEDCD1` at 40% |
| Main action | Main button, with its text | `#141413`, `#FFFFFF` | `#FAF9F5`, `#141413` |
| Indigo ★ | The shop's own colour: links, the chosen option | `#2F4B8F` | `#A9BBEE` |
| Problem | Refusals and faults: surface, text | `#F7ECEC`, `#7F2C28` | `#602A28`, `#EE8884` |
| Attention | Something to do or to know first | `#F6EEDF`, `#5A4815` | `#483A0F`, `#D1A041` |
| Done | Paid, ready, collected | `#E9F1DC`, `#265B19` | `#1B4614`, `#7AB948` |

- Text always has a contrast of at least 4.5 to 1 with what is behind it. Every pair above does.
- Do not use Anthropic's orange or logo: this is a shop inside Claude, not a page by Anthropic.

### Type

One family, the system sans-serif. Two weights: regular (400) and emphasized (600).

| Name | Size | Line height | Use |
| --- | --- | --- | --- |
| Title | 28 px | 1.1 | Once per view |
| Heading | 20 px | 1.25 | Cards, products, the total |
| Body | 16 px | 1.4 | Everything else, fields included |
| Caption | 14 px | 1.4 | Details that support something else |

- Sentence case everywhere. Lines of running text stay under 70 characters.
- Prices, quantities and times use figures of equal width. The purchase code uses the monospace font.

### Space and shape

- **Space ★:** 4, 8, 16, 24 and 40 px. Things that belong together are closer than things that do not.
- **Width ★:** content is at most 1080 px wide, with at least 16 px at each side.
- **Corners:** 8 px for buttons and fields, 12 px for cards.
- **Borders:** 1 px. No shadows: a border is enough.
- **Touch:** everything that can be pressed is at least 44 by 44 px.
- **Movement:** none is needed. Anything that moves stops when the buyer has asked for reduced motion.

### Pictures ★

Each product has one flat drawing, in indigo, white and at most one other colour, on a soft surface. The stitch pattern
belongs in these drawings only, never behind text or controls. A product without a drawing shows a plain one for its
type. Icons are outlined, in one colour, and always next to words.

## Words

- Write for a person who has never bought here: "Read the e-book", not "Call get_file".
- A button says what happens: "Add to cart", "Pay €76.90", "Collect parcel". Never "OK" or "Submit".
- A problem says what happened and what to do next. No blame, no codes, no apologies.
- Prices, times, places, notices and refusals come from the shop. Show them as they are: the page never works them out.
- Use the same word for the same thing everywhere: product, cart, order, parcel, purchase code.

## Components

Every component uses only the foundations above. A new one is added here before it is built.

### Actions

| Component | What it is for | Rules |
| --- | --- | --- |
| **Main button** | The one next step of a view or product | Filled. One per view; in the product list, one per product |
| **Secondary button** | Another useful step, such as Change or Copy | Outlined. Never next to a second main button |
| **Quiet button** | A small step back, such as Remove | Looks like a link, but keeps the full touch size |

States of all three: normal, focus, busy, unavailable. While busy, a button keeps its size, says what it is doing
("Paying…") and cannot be pressed again. The other buttons wait too.

### Choices and fields

| Component | What it is for | Rules |
| --- | --- | --- |
| **Field** | A quantity or a purchase code | The label is always visible above it. A problem appears right below it. Redrawing the page never changes what is being typed |
| **Option list** | One choice from a few, such as a pickup point | All options visible, never a drop-down menu. The whole row can be pressed. The chosen one has an indigo border and a mark |
| **Time picker** | One free time of a service | Days as headings, times as options below. Shows the last day listed. The chosen time is repeated in full |

### Content

| Component | What it is for | Rules |
| --- | --- | --- |
| **Card** | Groups one subject | Surface, border and 24 px inside, or 16 px on a phone. Never a card inside a card |
| **Product card** | One product to buy | Picture, name, price, type and stock, description, then the action at the bottom. Cards in a row are equally high |
| **Item row** | One product in the cart or the order | Small picture, name, quantity and price, then the details of its type, then its actions |
| **Order summary** | The last look before the next step | The total in heading size, the notices, then the main button |
| **Status** | How far an item is | A short word on a small coloured surface: Paid, Booked, On its way, Ready, Collected |
| **Purchase code** | The only key to a purchase | The full code, a Copy button and "Save this, it cannot be recovered". Visible from the first product until the end |

### Feedback

| Component | What it is for | Rules |
| --- | --- | --- |
| **Message** | The outcome of what the buyer just did | Next to what was pressed, read aloud by screen readers. Problem, attention or done |
| **Loading** | Waiting for the first answer | Grey shapes in the layout of what is coming. No spinner. After 10 seconds, say what is taking long |
| **Empty** | Nothing here yet, such as an empty cart | One sentence and the button that solves it |
| **No connection** | The shop cannot be reached | What is wrong, how to fix it and a Try again button. What was already on screen stays |

## Views

One view at a time, always in this order. A buyer who comes back lands on the view that fits the purchase.

| View | The one decision | Main button |
| --- | --- | --- |
| Products | What do I want? | Add to cart, or Choose a time |
| Cart | Is this right, and where do I collect it? | Check out |
| Payment | Do I agree with the total and the notices? | Pay, with the amount |
| Receive | What do I do now? | Read, or Collect parcel |

The layout is one column. From 720 px ★, products stand side by side and the order summary moves next to the cart.

## Before a change is done

- [ ] Each view has one clear next step.
- [ ] It works at 320, 390, 720 and 1280 px, without scrolling sideways.
- [ ] It reads well in light and in dark.
- [ ] Everything works by keyboard, and the focus is always visible.
- [ ] No text on screen is meant for an AI agent.
- [ ] Nothing on screen is worked out by the page itself.
