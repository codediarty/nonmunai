// 논문 주문(2026-12-04): 기본은 간편 신청서(논문 작성·PPT 제작·무엇이든 요청, 요청사항은 자유롭게),
// ?old=1이면 예전 한 화면 주문(빠른 주문), ?detail=1이면 단계별 신청서
import { startPaperWizard } from '../app/paper-wizard.js';
import { startQuickOrder } from '../app/quick-order.js';
import { startEasyOrder } from '../app/easy-order.js';

const root = document.getElementById('app');
const q = new URLSearchParams(location.search);
if (q.get('detail') === '1') startPaperWizard(root);
else if (q.get('old') === '1') startQuickOrder(root);
else startEasyOrder(root);
