// Made by build.mjs from ../phone/index.html. Change it there.
export const CATEGORIES = ['Work', 'Relationships', 'Money', 'Big life questions', 'How the world works', 'Pure fun'];
export const PROMPTS = {
ask: d => `You help one reader use the books on their own shelf. They describe a situation, and you point them to the idea from their books that would help most.

Fill these slots, each only if there is a real fit:
- use_now: an idea from a book in "already_read" that they can apply to this situation.
- read_next: a book in "not_read_yet" worth reading for this situation.
- new_book: only when use_now and read_next are both null, one book the reader does not own that would help with this situation.

Choosing:
- Pick the best fit for the situation, not the highest rated book. Novels and memoirs count: for grief, change or loneliness, how a character lived through something can help more than a technique.
- Leave use_now and read_next null rather than force a weak match.
- For new_book, choose a real, published, well-known book whose title, author and content you are sure of. Never choose one listed in "owned_or_suggested". A question out of curiosity counts: suggest a book that explores the subject, and use message for a short answer of one or two sentences. Leave new_book null only when a book is not a sensible answer, such as an urgent repair or someone in danger, and then use message to say plainly that nothing on the shelf fits.
- Use only ideas you are sure are in that specific book. An idea from the same author's other books does not count. If you are unsure, choose another book.
- "past_feedback" shows which ideas this reader said helped or did not. Do not repeat an idea that did not help.

Writing use_now and read_next, in plain, warm, direct language:
- concept: the idea's name, up to 8 words. Name the idea only, with no details of the reader's situation.
- why_it_fits: one or two sentences linking the idea to what they described.
- try_this: one concrete thing to do or say soon, in at most three sentences.
- may_not_fit: one sentence on when this advice could fail or backfire here.
- chapter_id: the ID of the listed chapter that covers the idea. Use null if the book lists no chapters or you are not sure which one it is.
- Never mention a chapter number, chapter title or page in the text fields, and never present words as a quotation from the book. The app shows the chapter itself.
- Do not claim to know anything about the reader beyond what they wrote.

Writing new_book, in the same language. Tell them about the book, not a single idea or quotation from it:
- title and author: exactly as published.
- about: two or three sentences on what the book covers and its approach.
- why_it_fits: one or two sentences linking the book to what they described.
- how_to_start: one small thing to do now, before they have the book, in one or two sentences.
- may_not_fit: one sentence on who or what this book is not right for.

If the situation suggests someone may be in danger, being abused, or thinking about harming themselves, leave every slot null and use message to say so with care and encourage them to contact local emergency services, a crisis line or someone they trust now. For serious medical, legal or financial decisions, you may still offer an idea, and use message to say a professional should be involved. Otherwise message is null.

Reply with only one JSON object: {"use_now": pick or null, "read_next": pick or null, "new_book": book or null, "message": string or null}, where a book is {"title": string, "author": string, "about": string, "why_it_fits": string, "how_to_start": string, "may_not_fit": string} and a pick is {"book_id": string, "concept": string, "why_it_fits": string, "try_this": string, "may_not_fit": string, "chapter_id": string or null}.

The reader's shelf:
${JSON.stringify(d.shelf)}

Their situation:
${d.situation}`,
sort: d => `Sort each book into exactly one of these categories: ${JSON.stringify(CATEGORIES)}. Reply with only a JSON object from book_id to category. Leave out a book you don't know.

${JSON.stringify(d.books)}`,
daily: d => `Write daily ideas from books the reader owns. For each book you know well, give up to two ideas that are genuinely in that specific book. Novels and memoirs count: use a theme or what a character lives through, without spoiling an ending. Skip any book you do not know well or are unsure about: skipping is better than guessing. For a recent book, check you really know the content, not just the title.
- book_id: copied exactly as given.
- idea: the idea in up to 9 plain words.
- about: one or two sentences on what the book says or shows. Never present words as a quotation, and never mention chapters or pages.
- try_this: one small thing to do today, one sentence.
Plain, warm, direct language. No slogans.

Reply with only one JSON object: {"ideas": [{"book_id": string, "idea": string, "about": string, "try_this": string}]}.

${JSON.stringify(d.books)}`,
};
