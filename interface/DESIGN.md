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

The four doors of the landing page ★ each have a quiet background of their own behind their picture:

| Door | Light | Dark |
| --- | --- | --- |
| Physical products | `#E1E7F4` | `#26304A` |
| Digital products | `#F5EAD0` | `#453A1E` |
| Services | `#E0EBDD` | `#2A3B28` |
| Everything | `#EDEBE3` | `#3A3936` |

- Text always has a contrast of at least 4.5 to 1 with what is behind it. Every pair above does.
- The page defines each of these once, with the same name, as `--page`, `--soft-surface` and so on.
- Do not use Anthropic's orange or logo: this is a shop inside Claude, not a page by Anthropic.

### Type

One family, the system sans-serif. Two weights: regular (400) and emphasized (600).

| Name | Size | Line height | Use |
| --- | --- | --- | --- |
| Statement ★ | 36 px, 44 px from 720 px | 1.1 | Only on the landing page. The first sentence emphasized, the second regular and quiet. Letters 0.02 em closer together |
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

**Doors:** one outlined icon each, in indigo: a parcel, a file, a calendar and four squares. They stand for a type of
product, never for one product.

**Products:** each has one flat drawing of the thing itself, in indigo, white and at most one other colour, on a soft
surface. It is plain: solid shapes and lines, without a pattern, a brand or words. A product without a drawing shows a
plain one for its type.

| Product | Its drawing |
| --- | --- |
| E-book | A reading tablet with lines of text |
| Notebook | A closed notebook with a band around it |
| Mug | A mug with a handle |
| Class | A board on a stand, with a few lines on it |
| Consultation | Two speech bubbles |

Icons are outlined, in one colour, and always next to words.

| Name | Light | Dark |
| --- | --- | --- |
| Drawing indigo | `#2F4B8F` | `#5B78C2` |
| Drawing white | `#FFFFFF` | `#FFFFFF` |
| Drawing gold, the one other colour | `#D79B22` | `#D79B22` |

The whole drawing also has to be clear at 64 px, because the cart and the order show it that small.

## Words

- **No theme:** the shop is called "Online Shop". Texts and pictures fit any shop, and never tell a story about it.
- Write for a person who has never bought here: "Read the e-book", not "Call get_file".
- A button says what happens: "Add to cart", "Pay €76.90", "Collect parcel". Never "OK" or "Submit".
- A problem says what happened and what to do next. No blame, no codes, no apologies.
- Prices, times, places, notices and refusals come from the shop. Show them as they are: the page never works them out.
  It only writes cents as euros, and counts down the seconds that the shop gives.
  One exception: the terms on the landing page are written in the page, because it has to work before the shop answers.
  A test fails when the shop changes its notices, so that both change together.
- **A refusal of the shop is two texts.** The first says what happened, for people: show it as it is. The second says
  what to do, for AI agents, and names tools: never show it. For a person, the buttons are the next step.
- **An item in an order works the same way.** Its status is shown in the words of the page, with a button or a sentence of
  the page as the next step. The `next_action` of the shop is for AI agents: never show it. For a status that the page
  does not know, it shows only the name of the status, such as "Waiting for print".
- Something that is broken is not a refusal: it is not two texts. Then the page says so in its own words.
- Use the same word for the same thing everywhere: product, cart, order, parcel, purchase code, payment ID.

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
  also hears what it is about: "Add to cart: Notebook".
- **The focus never gets lost.** When the pressed button disappears, the focus goes to what appeared instead.

### Choices and fields

| Component | What it is for | Rules |
| --- | --- | --- |
| **Field** | A quantity, a purchase code or a payment ID | The label is always visible above it. A problem appears right below it. Redrawing the page never replaces the field or changes what is being typed |
| **Option list** | One choice from a few, such as a pickup point | All options visible, never a drop-down menu. The whole row can be pressed. The chosen one has an indigo border and a mark |
| **Time picker** | One free time of a service | Days as headings, times as options below or beside them. Shows the last day listed. As many times in a row as fit with a mark beside them. Pressing a time chooses it at once. The chosen time is repeated in full |

### Content

| Component | What it is for | Rules |
| --- | --- | --- |
| **Terms bar** | The two terms that cost the buyer something in other shops | Above the top bar, on the landing page only: "Tax and delivery included · No account needed". Main action colours, caption size. One line; where it does not fit, it breaks between the two terms, and inside a term only when enlarged text makes that one too wide |
| **Top bar** | Moving around | The name of the shop, which leads to the landing page, then Products and Cart. On the landing page only the name and Cart: its doors lead to the products. After payment only the name, which leads nowhere: the order is all there is to do |
| **Door** | A way in from the landing page | Picture on its own background, name, one line on how you receive it, and an arrow. The whole door is one link-like button. Beside the picture on a phone, below it from 720 px |
| **Small door** | A way in that is not about products | A row with a small icon, name, one line and an arrow, between thin lines. Below the doors, three in a row from 1000 px |
| **Terms footer** | The terms a buyer has to know before the cart | At the end of the landing page, on a soft surface: "Payment is simulated: no real money" and "Orders cannot be cancelled" |
| **Cart bar** | The way on from the products | At the bottom of the products, from the first product on: the total and a secondary button. Never covers what has the focus |
| **Card** | Groups one subject | Surface, border and 24 px inside, or 16 px on a phone. Never a card inside a card |
| **Product card** | One product to buy | Picture, name, price, type and stock, description, then the action at the bottom. Cards in a row are equally high |
| **Item row** | One product in the cart or the order | Small picture, name, type, quantity and price, then the details of its type, then its actions |
| **Order summary** | The last look before the next step | The total in heading size, the notices, then the main button. A quantity that was typed but not saved is saved first, and the new total is shown before the checkout. When the shop refuses that quantity, the message stands below its field |
| **Status** | How far an item is | A short word on a small coloured surface. Done: In your cart, Paid, Booked, Ready, Collected. Attention: On its way. Soft surface: Sold out, Finished |
| **Purchase code** | The only key to a purchase | The full code, a Copy button and "Save this, it cannot be recovered". Visible from the first product until the end |
| **Payment ID** | Following an order without its key | On the paid order, below the total: the full ID, "Follow this order with it, or share it. It shows what you bought, how far it is, and where and when you receive it. It cannot open or change anything." and a Copy button |

### Feedback

| Component | What it is for | Rules |
| --- | --- | --- |
| **Message** | The outcome of what the buyer just did | Next to what was pressed, or below the title when that is gone. Read aloud by screen readers. Problem or attention: when all went well, the page itself shows it. Gone at the next press, whatever is pressed or chosen |
| **Loading** | Waiting for the first answer | Grey shapes in the layout of what is coming. No spinner. After 10 seconds, say what is taking long, also to a screen reader and also when the buyer gets here later |
| **Empty** | Nothing here yet, such as an empty cart | One sentence and the button that solves it |
| **No connection** | The shop cannot be reached | A card above the view: what is wrong, how to fix it and a Try again button. Always there when the products cannot be shown. Not there because of an old question, when the shop has answered a newer one. The focus goes to the card, unless it appears by itself while somebody types: then it is only read aloud. What was already on screen stays, and so does the purchase code. Only when somebody else signs in, everything goes and there is no button |

## Views

One view at a time, always in this order. A buyer who comes back lands on the view that fits the purchase, and a buyer
without one on the landing page.

| View | The one decision | Main button |
| --- | --- | --- |
| Landing | Where do I start? | None: the doors are equal |
| Products | What do I want? | Add to cart, or Choose a time |
| Cart | Is this right, and where do I collect it? | Check out |
| Payment | Do I agree with the total and the notices? | Pay, with the amount |
| Receive | What do I do now? | Read, or Collect parcel |

### Landing page

The root of the shop. It shows ways in, and never a product or the price of one. It answers the four questions of the
shop pillars in `CLAUDE.md`. From top to bottom:

1. **Terms bar and top bar.**
2. **Statement:** "One shop for products, downloads and services. One cart, one payment."
3. **Four doors,** four in a row from 1000 px and two from 720 px:

   | Door | Its line | Leads to |
   | --- | --- | --- |
   | Physical products | Collect them at a pickup point | The products of this type |
   | Digital products | Receive them right after paying | The products of this type |
   | Services | Book a time that suits you | The products of this type |
   | Everything | All products and services together | All products |

4. **Three small doors:**

   | Small door | Its line | Its icon |
   | --- | --- | --- |
   | Track an order | With your payment ID | A place on a map |
   | Open an earlier purchase | With your purchase code | A clock |
   | Shop with an AI agent | See how to connect one | A speech bubble |

5. **Terms footer.**

The landing page needs no answer from the shop, so it is there at once. When the shop cannot be reached, the No
connection card stands above it.

### Around the products

- **Products of one type** have the name of their door as title, and a quiet button "See everything". "Products" in the
  top bar always shows everything.
- **Track an order** is a view of its own: the field for the payment ID and the button Track. Below them, once found:
  when the order was paid, with the payment ID as one small line below it, then the parcel with its status, when it is
  ready and the pickup point, then each file and each service with its status. The status is what counts, so there are
  no prices and nothing to press. A quantity is shown from two: "2 pieces". What still needs the key says so: "Open it
  with the purchase code.", "Collect it with the purchase code." or "Go there at that time with the purchase code." A
  collected parcel shows when it was collected. An older order goes away at once when another ID is asked for, and stays
  when the same one is asked for again. A screen reader hears how far each part is. Tracking never touches the purchase
  that is open, and the browser does not save the ID. The words fit anybody who looks: "Parcel", not "Your parcel".
- **Open an earlier purchase** is a view of its own: the field for the code and the button Open.
- **Shop with an AI agent** is a view of its own, with text only: what an agent can do here, how to ask Claude, and how
  another agent connects.

Choosing a time is a step of the Products or the Cart view: it returns to where the buyer was.

The layout is one column. From 720 px ★, products stand two in a row, and from 1000 px three. The order summary then
stands next to the cart or the order.

## Before a change is done

- [ ] Each view has one clear next step.
- [ ] Nothing on the landing page names a product, a brand or a theme.
- [ ] It works at 320, 390, 720 and 1280 px, without scrolling sideways.
- [ ] It reads well in light and in dark.
- [ ] Everything works by keyboard, and the focus is always visible.
- [ ] A double click never does more than one press.
- [ ] No text on screen is meant for an AI agent.
- [ ] Nothing on screen is worked out by the page itself.
