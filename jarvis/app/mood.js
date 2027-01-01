// "Shut up", "kuch mat bolo" and "I'm playing": what the person wants from
// Jarvis from now on. Kept here, because an AI forgets it at the next sentence.
const not = /\b(?:don'?t|do not|stop|not|mat|never|no)\b|मत/iu;
const hush =
  /\b(?:shut (?:the \w+ )?up|be quiet|keep quiet|stay (?:quiet|silent)|be silent|stop talking|stop speaking|(?:don'?t|do not) (?:talk|speak|say anything)|chup (?:raho|ho|kar|karo|baith|reh)|chup$|(?:kuch+h?|kuchh?) (?:bhi )?(?:bol\w* )?mat (?:bol\w*|diyo)|(?:kuch+h?|kuchh?) bol\w* mat|mat bol\w*)\b|चुप|मत बोल|कुछ मत/iu;
const speak =
  /\b(?:you can (?:talk|speak)|talk to me|speak (?:up|again|now)|start (?:talking|speaking)|say something|answer me|reply to me|bolo|bol sakte|jawab do)\b|बोलो|जवाब दो/iu;
const question =
  /\?\s*$|^(?:hey |ok |okay |jarvis[, ]+)*(?:what|why|how|which|who|when|where|tell me|explain|kya|kyun|kaise|kaun|kab|kahan|batao)\b|\b(?:difference between|which is)\b|^(?:क्या|क्यों|कैसे|कौन|कब|कहाँ|बताओ)/iu;
const mine =
  /\b(?:i'?m playing|i am playing|i'?ll play|i will play|let me play|i play(?:ing)? myself|(?:stop|don'?t|do not) (?:the )?play(?:ing)?|(?:stop|don'?t|do not) mov(?:e|ing)|i'?m moving|main khel|mai khel|mujhe khelne)\b/iu;
const yours =
  /\b(?:you (?:can )?(?:now )?(?:play|continue)|(?:now )?you can play|play for me|continue (?:the game|playing)|your turn|play and win|win the game|make (?:a|the best|your) move|tum khelo|aap khelo)\b/iu;

class Mood {
  constructor() {
    this.quiet = false;
    this.handsOff = false;
  }
  hear(text) {
    const s = String(text || "").trim();
    if (!s) return this;
    if (hush.test(s)) this.quiet = true;
    // Called by its name, it answers again.
    else if (/^\W*(?:hey|hi|hello|ok|okay)[\s,]+jarvis\b/i.test(s)) this.quiet = false;
    else if (this.quiet && ((speak.test(s) && !not.test(s)) || question.test(s))) this.quiet = false;
    if (mine.test(s)) this.handsOff = true;
    else if (yours.test(s) && !not.test(s)) this.handsOff = false;
    return this;
  }
}
module.exports = { Mood };
