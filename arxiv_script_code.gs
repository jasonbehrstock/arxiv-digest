// SETTINGS
const RECIPIENT = 'first.last@gmail.com';
const FEED_URL = 'https://rss.arxiv.org/rss/math.GT+math.GR';

// Any one matching moves a paper into the first section.
const PRIORITY_KEYWORDS = [
  'hierarchical hyperbolicity',
  'coxeter',
];



//////////////////////////////////////

const TIME_ZONE = 'America/New_York';

// false = search titles and abstracts only.
// Change to true to search the author list as well.
const MATCH_AUTHORS = true;

const SCRIPT_VERSION = '2026-12-8-keywords-v3';
const HISTORY_LIMIT = 90; // Number of runs retained, not days.
const HISTORY_PREFIX = 'arxivRun_';

// Run this normally, either manually or from the existing trigger.
function sendArxivDigest(event) {
  runDigest_(false, event && event.triggerUid ? 'TRIGGER' : 'MANUAL');
}

// Second daily check, near 6 AM Eastern. Uses the same duplicate guard.
// A separate handler lets installation preserve the original overnight trigger.
function sendArxivDigestMorning(event) {
  runDigest_(false, event && event.triggerUid ? 'TRIGGER_6AM' : 'MANUAL_6AM');
}

// Optional: resend the CURRENT feed, not an older edition.
// Unlike the old version, this does not erase the saved date first.
function resendArxivDigest() {
  runDigest_(true, 'MANUAL_RESEND');
}

function runDigest_(force, source) {
  const properties = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  const started = new Date();
  const key = HISTORY_PREFIX + started.getTime() + '_' + Utilities.getUuid();
  const record = {
    startedAt: started.toISOString(),
    finishedAt: null,
    source: source,
    scriptVersion: SCRIPT_VERSION,
    keywords: PRIORITY_KEYWORDS.slice(),
    matchAuthors: MATCH_AUTHORS,
    status: 'STARTED',
    recipient: RECIPIENT,
    httpStatus: null,
    feedDate: null,
    feedPubDateRaw: null,
    previousLastArxivDate: null,
    rssItems: null,
    newPapers: null,
    revisions: null,
    duplicatesRemoved: null,
    missingAbstracts: null,
    priorityPapers: null,
    priorityNewPapers: null,
    priorityRevisions: null,
    papersSent: 0,
    priorityPapersSent: 0,
    emailAcceptedAt: null,
    error: null
  };

  let acquired = false;
  let mailAttempted = false;
  let mailAccepted = false;
  let failure = null;

  try {
    // Persist the start, even if execution is interrupted later.
    properties.setProperty(key, JSON.stringify(record));
    checkRecipient_();
    acquired = lock.tryLock(1000);
    if (!acquired) {
      record.status = 'SKIPPED_BUSY';
      return;
    }

    const response = UrlFetchApp.fetch(FEED_URL, {
      muteHttpExceptions: true
    });
    record.httpStatus = response.getResponseCode();
    if (record.httpStatus !== 200) {
      throw new Error('arXiv returned HTTP ' + record.httpStatus);
    }

    const root = XmlService.parse(response.getContentText()).getRootElement();
    const channel = root.getName() === 'rss' && root.getChild('channel');
    if (!channel) throw new Error('Unexpected arXiv feed format.');

    record.feedPubDateRaw = channel.getChildText('pubDate');
    const date = Date.parse(record.feedPubDateRaw);
    if (!Number.isFinite(date)) {
      throw new Error('Missing or invalid feed announcement date.');
    }
    record.feedDate = Utilities.formatDate(new Date(date), TIME_ZONE, 'yyyy-MM-dd');

    const stored = properties.getProperty('lastArxivDate');
    record.previousLastArxivDate = stored;
    const lastSent = Number(stored || 0);
    if (!Number.isFinite(lastSent) || !Number.isFinite(new Date(lastSent).getTime())) {
      throw new Error('Invalid lastArxivDate: ' + stored);
    }

    const items = channel.getChildren('item');
    record.rssItems = items.length;
    const digest = formatPapers_(items);
    record.newPapers = digest.newPapers;
    record.revisions = digest.revisions;
    record.duplicatesRemoved = digest.duplicatesRemoved;
    record.missingAbstracts = digest.missingAbstracts;
    record.priorityPapers = digest.priorityPapers;
    record.priorityNewPapers = digest.priorityNewPapers;
    record.priorityRevisions = digest.priorityRevisions;

    if (!digest.total) {
      record.status = 'SKIPPED_EMPTY_FEED';
      return;
    }
    if (!force && date <= lastSent) {
      record.status = 'SKIPPED_ALREADY_SENT';
      return;
    }
    if (MailApp.getRemainingDailyQuota() < 1) {
      throw new Error('No email recipient quota remains today.');
    }

    // If execution stops during sending, the outcome is unknown.
    record.status = 'SENDING';
    record.papersSent = null;
    record.priorityPapersSent = null;
    properties.setProperty(key, JSON.stringify(record));
    mailAttempted = true;
    MailApp.sendEmail({
      to: RECIPIENT,
      subject: 'arXiv GT + GR \u2014 ' + record.feedDate,
      body: digest.body
    });
    mailAccepted = true;
    record.emailAcceptedAt = new Date().toISOString();
    record.papersSent = digest.total;
    record.priorityPapersSent = digest.priorityPapers;
    record.status = 'SENT';

    // Only advance the date after sendEmail returns successfully.
    // A forced resend of an older feed must not move it backwards.
    properties.setProperty('lastArxivDate', String(Math.max(date, lastSent)));
    properties.setProperty('lastArxivSend', JSON.stringify({
      sentAt: record.emailAcceptedAt,
      feedDate: record.feedDate,
      newPapers: record.newPapers,
      revisions: record.revisions,
      papersSent: record.papersSent,
      priorityPapersSent: record.priorityPapersSent,
      priorityNewPapers: record.priorityNewPapers,
      priorityRevisions: record.priorityRevisions,
      scriptVersion: SCRIPT_VERSION
    }));
  } catch (error) {
    failure = error;
    record.error = String(error && error.message ? error.message : error).slice(0, 700);
    record.papersSent = mailAccepted ? record.papersSent : (mailAttempted ? null : 0);
    record.priorityPapersSent = mailAccepted ? record.priorityPapersSent :
      (mailAttempted ? null : 0);
    record.status = mailAccepted ? 'SENT_RECORD_UPDATE_FAILED' :
      (mailAttempted ? 'SEND_UNCONFIRMED' : 'FAILED');
    console.error(record.status + ': ' + record.error);
    throw error;
  } finally {
    record.finishedAt = new Date().toISOString();
    try {
      properties.setProperty(key, JSON.stringify(record));
      // Prune only this script's diagnostic records, never its other settings.
      const keys = properties.getKeys()
        .filter(k => k.startsWith(HISTORY_PREFIX)).sort();
      for (const oldKey of keys.slice(0, Math.max(0, keys.length - HISTORY_LIMIT))) {
        properties.deleteProperty(oldKey);
      }
    } catch (historyError) {
      console.error('Could not save/prune history: ' + historyError);
      // Expose a logging failure, without replacing an earlier error.
      if (!failure) throw historyError;
    } finally {
      console.log(JSON.stringify(record));
      if (acquired) lock.releaseLock();
    }
  }
}

// Build the email, with matching papers first and no papers removed.
function formatPapers_(items) {
  const dc = XmlService.getNamespace('http://purl.org/dc/elements/1.1/');
  const arxiv = XmlService.getNamespace('http://arxiv.org/schemas/atom');
  const matchers = buildKeywordMatchers_();
  const seen = new Set();
  const priority = [];
  const entries = [];
  const revisions = [];
  let newCount = 0;
  let revisionCount = 0;
  let priorityNewCount = 0;
  let priorityRevisionCount = 0;
  let duplicatesRemoved = 0;
  let missingAbstracts = 0;

  for (const item of items) {
    const title = plainText_(item.getChildText('title'));
    const authors = plainText_(item.getChildText('creator', dc));
    const rawLink = cleanText_(item.getChildText('link'));
    const match = rawLink.match(
      /^https?:\/\/arxiv\.org\/abs\/((?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7}))(?:v\d+)?$/i
    );
    if (!title || !authors || !match) {
      throw new Error('Invalid RSS entry. Title: "' + title + '"; link: "' + rawLink + '".');
    }
    const id = match[1];
    if (seen.has(id)) {
      duplicatesRemoved++;
      continue;
    }
    seen.add(id);

    const abstract = abstractText_(item.getChildText('description'));
    if (!abstract) missingAbstracts++;
    const fields = [title, abstract];
    if (MATCH_AUTHORS) fields.push(authors);
    const matched = findKeywords_(fields, matchers);

    const type = cleanText_(item.getChildText('announce_type', arxiv));
    const isRevision = type === 'replace' || type === 'replace-cross';
    if (isRevision) revisionCount++;
    else newCount++;

    let entry = title + '\n' + authors + '\nhttps://arxiv.org/abs/' + id;
    if (matched.length) {
      if (isRevision) {
        entry = '[Revision] ' + entry;
        priorityRevisionCount++;
      } else {
        priorityNewCount++;
      }
      entry += '\nMatched keywords: ' + matched.join('; ');
      priority.push(entry);
    } else if (isRevision) {
      revisions.push(entry);
    } else {
      entries.push(entry);
    }
  }

  const sections = [];
  if (priority.length) {
    sections.push('********** Keyword matches (' + priority.length + ') **********', ...priority);
  }
  if (entries.length) {
    if (priority.length) sections.push('********** Other new papers / cross-listings **********');
    sections.push(...entries);
  }
  if (revisions.length) {
    sections.push('********** Revisions **********', ...revisions);
  }
  return {
    body: sections.join('\n\n'),
    newPapers: newCount,
    revisions: revisionCount,
    total: newCount + revisionCount,
    duplicatesRemoved: duplicatesRemoved,
    missingAbstracts: missingAbstracts,
    priorityPapers: priority.length,
    priorityNewPapers: priorityNewCount,
    priorityRevisions: priorityRevisionCount
  };
}

// arXiv places its abstract after "Abstract:" in the RSS description.
function abstractText_(description) {
  const text = plainText_(description);
  const marker = /\bAbstract\s*:\s*/i.exec(text);
  if (marker) return text.slice(marker.index + marker[0].length).trim();
  // Also accept a description containing just an abstract.
  // Do not treat an arXiv metadata header alone as an abstract.
  return text.replace(
    /^arXiv:\s*\S+(?:\s+Announce\s+Type:\s*\S+)?\s*/i, ''
  ).trim();
}

function buildKeywordMatchers_() {
  const seen = new Set();
  const result = [];
  for (const value of PRIORITY_KEYWORDS) {
    const label = cleanText_(value);
    const phrase = normalizeMatchText_(label);
    if (!phrase || seen.has(phrase)) continue;
    seen.add(phrase);
    const variants = [phrase];
    if (phrase === 'mapping class group') variants.push('mapping class groups');
    result.push({label: label, variants: variants});
  }
  return result;
}

function findKeywords_(fields, matchers) {
  // Match each field separately: do not join the end of a title to an abstract.
  const texts = fields.map(text => ' ' + normalizeMatchText_(text) + ' ');
  return matchers.filter(matcher => matcher.variants.some(phrase =>
    texts.some(text => text.includes(' ' + phrase + ' '))
  )).map(matcher => matcher.label);
}

function normalizeMatchText_(value) {
  // Whole words/phrases; punctuation and hyphens act as word separators.
  // Thus Artin does not match Martin, and mapping-class groups is recognized.
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[\u00ad\u200b\ufeff]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function plainText_(value) {
  const named = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    ndash: '-', mdash: '-', hyphen: '-', thinsp: ' ', ensp: ' ', emsp: ' ',
    lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"'
  };
  let text = String(value || '');
  // XmlService decodes XML entities; handle remaining HTML entities as well.
  for (let pass = 0; pass < 2; pass++) {
    text = text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, entity) => {
      const key = entity.toLowerCase();
      if (key[0] !== '#') {
        return Object.prototype.hasOwnProperty.call(named, key) ? named[key] : whole;
      }
      const number = key[1] === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
      return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff)
        ? String.fromCodePoint(number) : whole;
    });
  }
  // Strip known HTML tags, not mathematical expressions between < and >.
  text = text.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(?:a|p|br|div|span|b|i|em|strong|small|sub|sup|code|pre|ul|ol|li|blockquote|h[1-6])\b[^>]*>/gi, ' ');
  return cleanText_(text);
}

// Run this at any time to display the saved history. It sends no email.
function showDigestHistory() {
  const properties = PropertiesService.getScriptProperties().getProperties();
  const keys = Object.keys(properties)
    .filter(k => k.startsWith(HISTORY_PREFIX)).sort().reverse();
  if (!keys.length) {
    console.log('No saved run history yet. Run sendArxivDigest first.');
    return;
  }
  console.log('Times are in ' + TIME_ZONE + '. New includes cross-listings.');
  console.log('RSS = raw entries; new/revisions = unique feed papers; priority = keyword matches found.');
  console.log('sent = all papers emailed; prioritySent = matching papers emailed. Old counts may be unknown.');
  console.log('"?" means unknown/not reached. SENT means sendEmail returned, not inbox delivery.');
  for (const key of keys) {
    try {
      const r = JSON.parse(properties[key]);
      const count = value => value == null ? '?' : String(value);
      console.log([
        formatLogDate_(r.startedAt),
        r.source,
        r.status,
        'feed=' + (r.feedDate || '?'),
        'RSS=' + count(r.rssItems),
        'new=' + count(r.newPapers),
        'revisions=' + count(r.revisions),
        'priority=' + count(r.priorityPapers),
        'sent=' + count(r.papersSent),
        'prioritySent=' + count(r.priorityPapersSent),
        'missingAbstracts=' + count(r.missingAbstracts)
      ].join(' | '));
      if (r.error) console.log('  Error: ' + r.error);
    } catch (error) {
      console.log('Unreadable history record ' + key + ': ' + error);
    }
  }
}

// Run this for the complete most-recent record and last successful send.
function showLatestDigestDetails() {
  const properties = PropertiesService.getScriptProperties().getProperties();
  const keys = Object.keys(properties)
    .filter(k => k.startsWith(HISTORY_PREFIX)).sort();
  console.log('Latest run:');
  console.log(keys.length ? JSON.stringify(JSON.parse(properties[keys[keys.length - 1]]), null, 2) : 'None');
  console.log('Last successful send recorded by this version:');
  console.log(properties.lastArxivSend || 'None recorded yet.');
  console.log('lastArxivDate: ' + (properties.lastArxivDate || '(not set)'));
}

function cleanText_(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function formatLogDate_(value) {
  return Utilities.formatDate(new Date(value), TIME_ZONE, 'yyyy-MM-dd HH:mm:ss Z');
}

function checkRecipient_() {
  if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(RECIPIENT)) {
    throw new Error('Set RECIPIENT to your email address.');
  }
}

// Run ONCE after pasting this version to add the morning check.
// Keeps the existing overnight trigger instead of recreating it.
// Re-running the installer does not add another morning trigger.
// The installer changes schedules only: no feed request, email, or date reset.
function installDailyDigest() {
  checkRecipient_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Another execution is running. Run installDailyDigest again after it finishes.');
  }

  try {
    // Google returns triggers for this project and the current account only.
    const triggers = ScriptApp.getProjectTriggers();
    const overnight = triggers.filter(trigger =>
      trigger.getHandlerFunction() === 'sendArxivDigest' &&
      trigger.getEventType() === ScriptApp.EventType.CLOCK
    );
    const morning = triggers.filter(trigger =>
      trigger.getHandlerFunction() === 'sendArxivDigestMorning' &&
      trigger.getEventType() === ScriptApp.EventType.CLOCK
    );

    if (!overnight.length) {
      ScriptApp.newTrigger('sendArxivDigest')
        .timeBased()
        .atHour(1)
        .everyDays(1)
        .inTimezone(TIME_ZONE)
        .create();
      console.log('Created missing overnight check in the 1-2 AM hour (' + TIME_ZONE + ').');
    } else {
      console.log('Kept existing overnight trigger unchanged.');
      // Do not guess which existing trigger has the user's preferred time.
      if (overnight.length > 1) {
        console.warn('More than one overnight trigger exists. Review Triggers for duplicate sendArxivDigest schedules.');
      }
    }

    if (!morning.length) {
      ScriptApp.newTrigger('sendArxivDigestMorning')
        .timeBased()
        .atHour(6)
        .nearMinute(0)
        .everyDays(1)
        .inTimezone(TIME_ZONE)
        .create();
      console.log('Added morning check near 6:00 AM (' + TIME_ZONE + '). Google allows +/- 15 minutes.');
    } else {
      console.log('Kept existing morning trigger unchanged.');
      // Only this new handler is deduplicated; unrelated triggers are untouched.
      for (const extra of morning.slice(1)) ScriptApp.deleteTrigger(extra);
      if (morning.length > 1) console.log('Removed duplicate morning triggers.');
    }

    console.log('Setup complete. Both checks use the same lastArxivDate guard. Saved history and send state are unchanged.');
  } finally {
    lock.releaseLock();
  }
}
