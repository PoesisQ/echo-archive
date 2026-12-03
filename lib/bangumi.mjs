import { createBangumiSearch } from '../public/bangumi.js';

export const searchBangumi = createBangumiSearch({
  userAgent: process.env.BANGUMI_USER_AGENT || 'Codex/TIERandMARKET/1.0',
});
