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
- **Movement:** none. Nothing on the page moves by itself. It only scrolls after a press or when a view opens: see
  "Actions".

### Pictures ★

**Doors:** one outlined icon each, in indigo: a parcel, a file, a calendar and four squares. They stand for a type of
product, never for one product.

**Products:** each general product has one flat drawing of the thing itself, in indigo, white and at most one other
colour, on a soft surface. It is plain: solid shapes and lines, without a pattern, a brand or words. A product without a
drawing, such as every product in Bioscience, shows a plain one for its type.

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

- **No theme:** the shop is called "Online Shop". Texts and pictures fit any shop, and never tell a story about it. The
  one exception, asked for by the owner, is the category Bioscience. It has no brand and no story either, and the landing
  page never names it.
- Write for a person who has never bought here: "Read the e-book", not "Call get_file".
- A button says what happens: "Add to cart", "Pay €76.90", "Collect parcel". Never "OK" or "Submit".
- A problem says what happened and what to do next. No blame, no codes, no apologies.
- Prices, facts, times, places, warnings, how a product is received, the areas with their number of products, notices and
  refusals come from the shop. Show them as they are: the page never works them out. It only writes cents as euros, and
  counts down the seconds that the shop gives.
  One exception: the terms on the landing page are written in the page, because it has to work before the shop answers.
  A test fails when the shop changes its notices, so that both change together.
- **One price at a time.** When the cart has another price for a product than its card, its row or its page, these show
  the price of the cart.
- **A refusal of the shop is two texts.** The first says what happened, for people: show it as it is. The second says
  what to do, for AI agents, and names tools: never show it. For a person, the buttons are the next step.
- **An item in an order works the same way.** Its status is shown in the words of the page, with a button or a sentence of
  the page as the next step. The `next_action` of the shop is for AI agents: never show it. For a status that the page
  does not know, it shows only the name of the status, such as "Waiting for print".
- Something that is broken is not a refusal: it is not two texts. Then the page says so in its own words.
- Use the same word for the same thing everywhere: product, category, area, cart, order, parcel, purchase code,
  payment ID, eight words.

## Components

Every component uses only the foundations above. A new one is added here before it is built.

### Actions

| Component | What it is for | Rules |
| --- | --- | --- |
| **Main button** | The one next step of a view or product | Filled. One per view; on the product cards and in the paid order, one per product or parcel. A row of an area or a product has none |
| **Secondary button** | Another useful step, such as Change or Copy | Outlined. Never next to a second main button |
| **Quiet button** | A small step back, a closer look or a rare step, such as See details, Remove or Get a new code | Looks like a link, but keeps the full touch size |

States of all three: normal, focus, busy, unavailable. While busy, a button keeps its size, says what it is doing
("Paying…") and cannot be pressed again. The other buttons wait too.

- **A press only counts for what it was meant for.** After each change of the page, every button and option ignores
  presses for 0.6 seconds. Otherwise the second click of a double click on "Check out" pays, or one on "Change the cart"
  chooses a pickup point. Drawing the page again without a change does not count as one. An arrow key in an option list
  always counts. Holding Enter down is one press.
- **The name of a button starts with its visible words.** When the page has more buttons with those words, a screen reader
  also hears what it is about: "Add to cart: Notebook".
- **The focus never gets lost.** When the pressed button disappears, the focus goes to what appeared instead. When a
  buyer goes back to a product that has left its list, that is the next product, or the one before it at the end of the
  list. So the buyer keeps their place.
- **What was pressed stays in view.** When a press pushes its button down, or makes the cart bar appear over it, the page
  scrolls just far enough to show the button, or what appeared instead. It does so only when some of the button was on
  screen just before the answer: a buyer who scrolled away stays there. What went wrong comes first: when a press ends
  with a card at the top, the page shows that card, also when the same card stood there already. A new message is
  brought into view too.
- **A view opens with its title in view.** It starts at its top. When the title would be below the screen or under the
  cart bar, the page scrolls down just far enough to show it. Going back leads to the button that was pressed instead.

### Choices and fields

| Component | What it is for | Rules |
| --- | --- | --- |
| **Field** | A quantity, a purchase code, a payment ID or the eight words | The label is always visible above it. For the eight words it has room for all of them on a phone, and Enter sends them. A problem appears right below it. Redrawing the page never replaces the field or changes what is being typed |
| **Option list** | One choice from a few, such as a pickup point | All options visible, never a drop-down menu. The whole row can be pressed. The chosen one has an indigo border and a mark |
| **Time picker** | One free time of a service | Days as headings, times as options below or beside them. Shows the last day listed. As many times in a row as fit with a mark beside them. Pressing a time chooses it at once. The chosen time is repeated in full |

### Content

| Component | What it is for | Rules |
| --- | --- | --- |
| **Terms bar** | The two terms that cost the buyer something in other shops | Above the top bar, on the landing page only: "Tax and delivery included · No account needed". Main action colours, caption size. One line; where it does not fit, it breaks between the two terms, and inside a term only when enlarged text makes that one too wide |
| **Top bar** | Moving around | The name of the shop, which leads to the landing page, then Products and Cart. On the landing page only the name and Cart: its doors lead to the products. After payment only the name, which leads nowhere: the ways on stand below the order |
| **Door** | A way in from the landing page | Picture on its own background, name, one line on how you receive it, and an arrow. The whole door is one link-like button. Beside the picture on a phone, below it from 720 px |
| **Small door** | A way in that is not about products on the landing page, and the way to Bioscience and to each of its areas | A row with a small icon, name, one line and an arrow, between thin lines. Three in a row from 1000 px, and one that stands alone takes the whole width. An area has the icon of its type and, below its line, its number of products: "44 products" or "1 product" |
| **Terms footer** | The terms a buyer has to know before the cart | At the end of the landing page, on a soft surface: "Payment is simulated: no real money", "Orders cannot be cancelled" and "No parcel or booking is real" |
| **Cart bar** | The way on from the products, Bioscience, an area and the product page | At the bottom of each, from the first product on: the total and a secondary button. Never covers what has the focus, also when enlarged text makes it higher |
| **Card** | Groups one subject | Surface, border and 24 px inside, or 16 px on a phone. Never a card inside a card |
| **Product card** | One product to buy | Picture, name, price, type and stock, description, the quiet button "See details", then the action at the bottom. Cards in a row are equally high |
| **Product row** | One product in an area | Name, price, and "Sold out" or "In your cart". The whole row opens the product page. No picture. No button to buy either, so nobody misses a warning |
| **Fact list** | What a buyer compares | The names and values of the shop, in its order. No heading: the names are the labels. A value stands beside its name, or below it where enlarged text leaves no room for both, so no word is broken |
| **Warning** | What to know before buying this product | Only when it has one. Attention colours: "Important:" and the text of the shop |
| **Item row** | One product in the cart or the order | Small picture, name, type, quantity and price, then the details of its type, then its actions |
| **Order summary** | The last look before the next step | The total in heading size, the notices, then the main button. A quantity that was typed but not saved is saved first, and the new total is shown before the checkout. When the shop refuses that quantity, the message stands below its field |
| **Status** | How far an item is | A short word on a small coloured surface. Done: In your cart, Paid, Booked, Ready, Collected. Attention: On its way. Soft surface: Sold out, Finished |
| **Purchase code** | The key to one purchase | The full code and a Copy button. Visible from the first product until the end, except while the eight words are shown: one secret at a time. Below it: "Save this: it opens this purchase again. Without an account it cannot be recovered." Only when the purchase is in the account, and the buyer has said "I saved them" or has typed the words to sign in: "Your eight words open this purchase too." |
| **Eight words** | The key to all purchases | The words in reading order with their numbers, two in a row on a phone and four from 720 px, and a Copy button. Enlarged text puts fewer in a row, so no word is ever broken. Shown once, when they are new |
| **Purchase row** | One purchase in the list | What is in it, the total, "Paid" with the time or "Not paid yet", and a secondary button Open. A quantity is shown from two: "Notebook, 2 pieces". Beside Open the quiet button "Get a new code", only when the purchase is paid and was started in this account, and the buyer has the words. It takes two presses: the first only says what stops working |
| **Payment ID** | Following an order without its key | On the paid order, below the total: the full ID, "Follow this order with it, or share it. It shows what you bought, how far it is, and where and when you receive it. It cannot open or change anything." and a Copy button |

### Feedback

| Component | What it is for | Rules |
| --- | --- | --- |
| **Message** | The outcome of what the buyer just did | Next to what was pressed, or below the title when that is gone. Read aloud by screen readers. Problem or attention: when all went well, the page itself shows it. Gone at the next press, whatever is pressed or chosen |
| **Loading** | Waiting for the first answer | Grey shapes in the layout of what is coming. No spinner. After 10 seconds, say what is taking long, also to a screen reader and also when the buyer gets here later |
| **Empty** | Nothing here yet, such as an empty cart | One sentence and the button that solves it |
| **No connection** | The shop cannot be reached | A card above the view: what is wrong, how to fix it and a Try again button. Always there when the products cannot be shown. Not there because of an old question, when the shop has answered a newer one. The focus goes to the card, unless it appears by itself while somebody types: then it is only read aloud. What was already on screen stays, and so does the purchase code. Only when somebody else signs in, everything goes and there is no button |

## Views

One view at a time, always in this order. Bioscience, its areas and the product page can be skipped. A buyer who comes
back lands on the view that fits the purchase, and a buyer without one on the landing page.

| View | The one decision | Main button |
| --- | --- | --- |
| Landing | Where do I start? | None: the doors are equal |
| Products | What do I want? | Add to cart, or Choose a time |
| Bioscience | Which area do I need? | None: the areas are equal |
| Area | Which product is it? | None: each row opens its product |
| Product | Is this what I want, and what do I risk? | Add to cart, or Choose a time. Sold out: See the products |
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

   "Products" here are the cards of the general products, with the way to Bioscience above them.

4. **Three small doors:**

   | Small door | Its line | Its icon |
   | --- | --- | --- |
   | Track an order | With your payment ID | A place on a map |
   | Your purchases | With your eight words or a purchase code. Signed in: "You are signed in" | A clock |
   | Shop with an AI agent | See how to connect one | A speech bubble |

5. **Terms footer.**

The landing page needs no answer from the shop, so it is there at once. When the shop cannot be reached, the No
connection card stands above it.

### Bioscience

The category for laboratories. Each view starts at its top with a quiet button that names where it leads, and going back
returns the focus to the row that was pressed.

1. **A row on Products,** above the cards: "Bioscience", with a line for the door the buyer came through. It only stands
   there when the shop has products in Bioscience behind that door.

   | Door | Its line |
   | --- | --- |
   | Everything | Products and files for a laboratory |
   | Physical products | Physical products for a laboratory |
   | Digital products | Text files for a laboratory |
   | Services | Services for a laboratory |

   The first line gets services too, as soon as Bioscience has them.
2. **Bioscience:** "Back to products", or to the products of the door. The title, the line of the row that was pressed,
   then a small door for each area behind that door, in the order of the shop. When there is only one area, this view is
   skipped: the row leads straight to the area, and the area back to the products.
3. **An area:** "Back to Bioscience". Its name as title, its line, then a product row for each of its products, in the
   order of their names. When the shop has nothing in it any more, the text of the shop and "See the products" stand
   there. While the name is not known, the title is "Bioscience". Like the products, an area is shown at once and then
   read again. After a refusal or a lost answer, the page reads it again too.

### Product page

One product in full. "See details" on its card opens it, or its row in an area. From top to bottom:

1. The quiet button "Back to products", or "Back to physical products", "Back to digital products" or "Back to
   services", or back to the area by its name: "Back to Labware and teaching". The focus returns to the "See details" or
   the row that was pressed.
2. Picture, name as title, price, type and stock.
3. Description and fact list.
4. "How you receive it", with the text of the shop.
5. The warning, if there is one.
6. "Before you buy", with the terms of the shop.
7. The same actions as on the card. The buyer stays here after adding it or choosing a time. When it is sold out: "Sold
   out" and "See the products".

Without a product to show, the title is "Product". When the shop refuses it, its text and "See the products" stand below.
When a message above already gives the same reason, only the button stands there. After a refusal or a lost answer, the
page reads the product again.

### Around the products

- **Products of one type** have the name of their door as title, and a quiet button "See everything". "Products" in the
  top bar always shows the general products of every type and the way to all of Bioscience.
- **Track an order** is a view of its own: the field for the payment ID and the button Track. Below them, once found:
  when the order was paid, with the payment ID as one small line below it, then the parcel with its status, when it is
  ready and the pickup point, then each file and each service with its status. The status is what counts, so there are
  no prices and nothing to press. A quantity is shown from two: "2 pieces". What still needs the key says so: "Open it
  with the purchase code.", "Collect it with the purchase code." or "Go there at that time with the purchase code." A
  collected parcel shows when it was collected. An older order goes away at once when another ID is asked for, and stays
  when the same one is asked for again. A screen reader hears how far each part is. Tracking never touches the purchase
  that is open, and the browser does not save the ID. The words fit anybody who looks: "Parcel", not "Your parcel".
- **Your purchases** is a view of its own. A card "Open one purchase" always has the field for a purchase code and the
  button Open.
  - **Signed out,** above it a card "Sign in": the field "Your eight words" with "In the order you wrote them down.
    Capitals, commas and numbers do not matter.", and the main button Sign in. When this browser has a purchase, it also
    says how many join, so that a buyer on a shared computer notices those of somebody else: "1 purchase of this browser
    joins your account." or "3 purchases of this browser join your account." The purchase that is open does not count
    while its cart is empty: it joins, but the list leaves it out. Below both cards "No words yet?": "An account here is
    only eight words: no name, no email. They open all your purchases, also in another browser or with an AI agent. You
    can always buy without them." and the secondary button "Get eight words".
  - **Signed in,** above it "You are signed in, also after you close this page. On a computer that others use, sign
    out.", then a purchase row for each purchase, or "Nothing here yet. What you buy now comes here by itself." The card
    says "It joins this list." Below it the secondary buttons "Get new words" and "Sign out". When the browser
    does not keep these words, because it keeps nothing or is full: "You are signed in until this page closes. This
    browser does not remember it." instead.
  - **A new code for a purchase** stops a code that somebody copied. The first press on "Get a new code" only says "The
    code of this purchase then stops working for everybody, also in your own notes and in links, and the purchase leaves
    every other account. If somebody saw your eight words too, get new words first: whoever has the words sees the new
    code." and the button becomes "Get a new code anyway". After the second press it says at the button Open: "This
    purchase has a new code: open it to see it. The old one does not open anything any more. The payment ID stays the
    same: whoever has it can still follow the order." The buyer stays on the list, to do the next one too. Another tab
    that has this purchase open closes it at its next change, such as Collect parcel, and shows the list. There it says
    "The purchase that was open here is closed: its code does not work any more.", then what the shop said about the
    code, then "The code that does not work is in the field below." The page says the same when it opens again with a
    code that was replaced.
  - **Signing out after "Not now"** would leave nobody with the words. So the first press only says "Nobody wrote down the
    eight words. After you sign out, only the purchase codes open these purchases. Get new words first." and the button
    becomes "Sign out anyway".
  - **When the account fails** and the shop does not: "The account does not work right now. Wait a moment, then try again.
    You can buy without it." In place of the list it has a button Try again.
- **Your eight words** is a view of its own, for new words only. Below the words: "Write these words down, in this order.
  Whoever has them has all your purchases. This is the only time you see them: nobody can give them to you again, not
  even the shop." The main button is "I saved them". It comes back after a reload until the buyer has chosen.
  - **The first words** already open the purchases of this browser when they appear. The quiet button is "Not now".
  - **New words** wait for the buyer: "Your old words work until you press the button. After that only these do. A
    purchase code that somebody already has keeps working. Your purchases show where you can get a new one." The quiet
    button is "Keep my old words".
  - **When the answer to "I saved them" gets lost,** the shop may have replaced the old words already. So that text and
    "Keep my old words" go away. The quiet button is then "Sign out". Its first press only says "The shop has not answered
    yet which words work, the old or the new ones. Keep both: if one set shows nothing, use the other one." and the button
    becomes "Sign out anyway". After "Not now" for the first words it says "Nobody wrote down the old words, and the shop
    has not answered yet whether the new ones work. After you sign out, maybe only the purchase codes open these
    purchases. Press "I saved them" again first."
- **The browser remembers every purchase** that was started in it, also after "Start a new purchase", and all of them join
  an account. They leave the browser only together with that account: when the buyer signs out, or when its words stop
  working. A code that was replaced leaves too, at the latest when the shop refuses to open it. When somebody else signs
  in to Claude, the purchases and the words of the person before go as soon as an open page hears of it from Claude. What
  the next person has started stays.
- **The paid order** offers the account, buying never does. Not in an account: "Eight words open all your purchases, so
  you need no codes.", "Get eight words" and the quiet button "I have eight words", which leads to the sign-in, so that
  nobody ends up with a second set. In the account: "This order is in your purchases." and "Your purchases", and
  under "Start a new purchase": "This one stays in your purchases." Signed in, but not known to be in the account: only
  "Your purchases", where it joins.
- **Signed out by itself,** because the words were replaced elsewhere: what the buyer was doing goes on, in every tab, with
  the purchase that is open. The other purchases of the account leave the browser, so that they never join the account of
  the next person. The
  card "Sign in" then starts with "This browser is signed out: its words do not open an account any more. Sign in with
  your newest words.", also after a reload, until the buyer signs in.
- **Every tab is the same:** signing in or out in one tab counts in all of them, once a busy button is done. Signing out
  takes only what is known to be in the account out of the browser. When a tab of the person before takes their words
  away, the next person keeps what they started meanwhile.
- **Shop with an AI agent** is a view of its own, with text only: what an agent can do here, how to ask Claude, and how
  another agent connects.

Choosing a time is a step of the Products, the Product or the Cart view: it returns to where the buyer was.

The layout is one column. From 720 px ★, product cards stand two in a row, and the order summary stands next to the cart
or the order. From 1000 px, product cards and rows stand three in a row.

## Before a change is done

- [ ] Each view has one clear next step.
- [ ] Nothing on the landing page names a product, a category, a brand or a theme.
- [ ] It works at 320, 390, 720 and 1280 px, without scrolling sideways.
- [ ] It reads well in light and in dark.
- [ ] Everything works by keyboard, and the focus is always visible.
- [ ] A double click never does more than one press.
- [ ] No text on screen is meant for an AI agent.
- [ ] Nothing on screen is worked out by the page itself.
