const isNotComeOne = req => /notcomeone/i.test(req.get('user-agent') || '');
const isAllowedLanguage = value => /^(?:en|es)(?:[-_][a-z0-9]+)?$/i.test(String(value));
const clientLocale = (req, value) => isNotComeOne(req) && !isAllowedLanguage(value) ? 'en_US' : value;

module.exports = { isNotComeOne, isAllowedLanguage, clientLocale };
