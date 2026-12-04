// 가격 카드와 문장 속 대표 금액: 홈과 가격 안내에서 함께 씀
// 운영자가 가격표를 바꾸면 화면의 금액을 서버 가격표로 다시 채운다.
// 2026-12-04 단일가부터: 맡길 일 카드·문장의 금액(<b data-code="P-WRITE">)은 그 상품 가격, 논문 종류·분량별 대표 금액(<span data-q="master:80">)과
// 예전 논문 종류 카드(.tier)는 종류·분량과 관계없이 논문 작성(P-WRITE) 가격으로 보여 준다
import { DISPLAY_CATALOG } from '../core/pricing.js';
import { $, $$ } from '../ui/dom.js';

export function initTiers({ onCatalog } = {}) {
  const wonNum = (n) => Math.round(Number(n) || 0).toLocaleString('ko-KR');
  import('./api.js').then(async (A) => {
    if (!A.apiReady()) return;
    const c = await A.loadConfig();
    if (!c || c.offline || !c.catalog) return;
    const catalog = c.catalog || DISPLAY_CATALOG;
    if (onCatalog) onCatalog(catalog);
    // 서버 가격표에 아직 없는 새 상품은 기본 가격 그대로 둔다
    const live = (code) => (catalog.items || []).find((i) => i.code === code && i.active !== false && Number(i.price) > 0);
    for (const el of $$('[data-code]')) {
      const it = live(el.dataset.code);
      if (it) el.textContent = wonNum(it.price);
    }
    const write = live('P-WRITE');
    if (!write) return;
    for (const el of $$('[data-q]')) el.textContent = wonNum(write.price);
    for (const card of $$('.tier[data-tier]')) {
      const t = $('[data-tier-total]', card); if (t) t.textContent = wonNum(write.price);
      const was = $('.tier-was', card); if (was) was.hidden = true;
    }
  }).catch(() => { /* 기본 가격 그대로 */ });
}
