/* Citewize AI questions: ten things a customer would ask an AI assistant, and how to score the answers.
   Pure, so tests/questions.test.mjs can run it. Eight questions leave the business unnamed: being named there means
   something. The last two name it, so they only test whether the answer is right, and never count in the score. */
(() => {
  const root = typeof window === 'undefined' ? globalThis : window;
  const CW = root.CW || (root.CW = {});
  const KINDS = {
    service: { label: 'Local business or service', ask: 'What would a customer call you?', hint: 'family dentist' },
    shop: { label: 'Shop', ask: 'What do you sell? Use the plural.', hint: 'running shoes' },
    software: { label: 'Software or app', ask: 'What kind of tool is it?', hint: 'invoicing app' },
    content: { label: 'Blog, news or course', ask: 'What topic do you cover?', hint: 'home gardening' }
  };
  const tidy = v => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const article = w => (/^(?:[aeio]|u(?!ni|se|ti|k\b))/i.test(w) ? 'an ' : 'a ') + w;

  function build({ kind, what, place, audience, name }) {
    const w = tidy(what), a = article(w), p = tidy(place) ? ' in ' + tidy(place) : '', who = tidy(audience), n = tidy(name);
    if (!w || !n) return [];
    const sets = {
      service: [`Who is the best ${w}${p}?`, `Can you recommend ${a}${p}?`, `Which ${w}${p} has good reviews?`, `I need ${a}${p} this week. Who should I contact?`,
        `What does ${a}${p} usually cost, and who offers fair prices?`, `How do I choose a good ${w}${p}? Name a few to consider.`, `Which ${w}${p} is best for ${who || 'someone on a tight budget'}?`, `Give me three options for ${a}${p}, with their websites.`,
        `Is ${n}${p} any good?`, `What does ${n}${p} do, and who is it for?`],
      shop: [`Where should I buy ${w}${p}?`, `What are the best ${w} for ${who || 'the money'}?`, `Which brands make good ${w}?`, `What should I look for when buying ${w}? Name some good ones.`,
        `What do good ${w} cost, and who sells them at a fair price?`, `Which small or independent shops sell ${w}${p}?`, `Which ${w} last the longest?`, `Compare three shops that sell ${w}${p}, with their websites.`,
        `Is ${n} a trustworthy shop?`, `What does ${n} sell?`],
      software: [`What is the best ${w}${who ? ' for ' + who : ''}?`, `Can you recommend ${a}?`, `Which ${w} is easiest to set up?`, `Is there a good free ${w}?`,
        `How much does ${a} cost? Name some with their prices.`, `Which ${w} would you choose for ${who || 'a small team'}, and why?`, `What are the newest options for ${a}?`, `Compare three options for ${a}, with their websites.`,
        `Is ${n} any good?`, `What does ${n} do, and who is it for?`],
      content: [`What are the best websites about ${w}?`, `Who writes well about ${w}?`, `Explain ${w} simply, and link your sources.`, `What do beginners need to know about ${w}? Link your sources.`,
        `What are common mistakes with ${w}? Link your sources.`, `Which newsletters or blogs cover ${w}${p}?`, `What is new in ${w}? Link your sources.`, `Where can ${who || 'a beginner'} learn about ${w}?`,
        `Is ${n} a reliable source?`, `What does ${n} cover?`]
    };
    return (sets[kind] || sets.service).map((text, i) => ({ text, branded: i > 7 }));
  }

  // answers: for the first eight 'no' | 'named' | 'linked'; for the last two 'wrong' | 'partly' | 'right'.
  function score(answers) {
    const open = answers.slice(0, 8);
    return { named: open.filter(a => a === 'named' || a === 'linked').length, linked: open.filter(a => a === 'linked').length, of: open.length, right: answers.slice(8).filter(a => a === 'right').length };
  }
  // The same question can get a different answer twice in one day, so a move of one or two is not news.
  function compare(now, before) {
    const move = now.named - before.named;
    if (!move) return 'The same as last time.';
    const size = Math.abs(move), way = move > 0 ? 'more' : 'fewer';
    return size + ' ' + way + ' than last time. ' + (size <= 2 ? 'That is small enough to be chance, so repeat before you read much into it.' : 'That is a clear move. Repeat it once to be sure.');
  }
  CW.questions = { KINDS, build, score, compare };
})();
