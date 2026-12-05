import { ArrowLeft } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useApiResource } from '../../../hooks/useApiResource.js';
import { loadPublicPurchasePolicy } from '../../../services/public-policy-api.js';
import { formatVnd } from '../../../utils/product-format.js';
import { purchasePolicyProductBack } from '../../../utils/purchase-policy-navigation.js';
import './public-policies.css';

const sections = [
  ['ordering', 'Đặt hàng'],
  ['delivery-payment', 'Giao, nhận và thanh toán'],
  ['refunds', 'Huỷ đơn và hoàn tiền'],
  ['faulty-products', 'Sản phẩm lỗi'],
  ['ratings', 'Đánh giá sản phẩm']
];

function PurchaseRules({ policy }) {
  const content = [
    <p key="ordering">Bạn chỉ có thể đặt số lượng sản phẩm còn khả dụng (số lượng tồn kho trừ số lượng đã giữ cho các đơn hàng chưa hoàn tất). Khi đặt hàng, số lượng sản phẩm được giữ cho đơn đến khi hàng rời cửa hàng hoặc đơn bị huỷ.</p>,
    <ul key="delivery">
      <li><strong>Giao tận nơi:</strong> phí giao hàng cố định {formatVnd(policy.deliveryFeeVnd)}. Bạn có thể thanh toán trước qua payOS hoặc trả tiền mặt khi nhận hàng.</li>
      <li><strong>Nhận tại cửa hàng:</strong> đến nhận trong {policy.pickupDeadlineHours} giờ kể từ khi đơn được đánh dấu sẵn sàng. Bạn có thể thanh toán trước hoặc trả tiền tại cửa hàng khi lấy hàng. Hàng chỉ được giao khi đã thanh toán đầy đủ.</li>
      <li>Đơn thanh toán trước phải được thanh toán qua payOS trong {policy.paymentDeadlineHours} giờ kể từ khi đặt hàng.</li>
      <li>Khách hàng đã từ chối nhận hàng quá {policy.refusalLimit} lần, tính từ khi tạo tài khoản, chỉ được thanh toán trước. Không đến lấy đơn tại cửa hàng đúng hạn cũng được tính là một lần từ chối nhận hàng; đơn trả trước chưa thanh toán đúng hạn không được tính.</li>
    </ul>,
    <ul key="refunds">
      <li>Đơn trả trước không được thanh toán đúng hạn hoặc đơn nhận tại cửa hàng không được lấy đúng hạn sẽ tự động bị huỷ và số lượng hàng đã giữ được giải phóng.</li>
      <li>Bạn có thể huỷ đơn khi còn ở trạng thái Đã đặt, trước khi đơn được bàn giao cho đơn vị vận chuyển hoặc được đánh dấu sẵn sàng để nhận tại cửa hàng. Việc huỷ này không tính là từ chối nhận hàng.</li>
      <li>Đối với đơn đã thanh toán trước bị huỷ hoặc trả lại: hoàn toàn bộ số tiền, bao gồm phí giao hàng, nếu Paw World có lỗi, đơn vị vận chuyển không giao được hoặc khách hàng huỷ đơn khi còn ở trạng thái Đã đặt.</li>
      <li>Đối với đơn đã thanh toán trước, nếu khách hàng từ chối nhận hàng không có lý do, chỉ hoàn tiền hàng, không hoàn phí giao hàng.</li>
      <li>Paw World chuyển khoản hoàn tiền cho bạn.</li>
    </ul>,
    <ul key="faulty">
      <li>Khi nhận sản phẩm lỗi hoặc sai sản phẩm, hãy gửi báo cáo kèm ảnh trong vòng {policy.faultyProductReportDays} ngày kể từ khi đơn được giao hoặc được nhận tại cửa hàng (thời hạn hiện hành).</li>
      <li>Paw World kiểm tra và quyết định đổi đúng cùng sản phẩm, hoàn tiền hoặc từ chối yêu cầu. Nếu không còn cùng sản phẩm để đổi, Paw World sẽ hoàn tiền thay thế.</li>
      <li>Khi được hoàn tiền, số tiền hoàn là số tiền đã trả cho số lượng sản phẩm lỗi trên dòng đơn hàng, sau giảm giá theo hạng khách hàng, không bao gồm phí giao hàng. Paw World chuyển khoản hoàn tiền cho bạn.</li>
      <li>Không nhận lại sản phẩm chỉ vì khách hàng đổi ý.</li>
    </ul>,
    <p key="ratings">Mỗi sản phẩm trong một đơn hàng trực tuyến được đánh giá một lần, từ 1 đến 5 sao, trong {policy.ratingWindowDays} ngày kể từ khi đơn được giao hoặc được nhận tại cửa hàng. Bạn có thể viết nhận xét nếu muốn. Không đánh giá sản phẩm mua tại quầy. Admin có thể ẩn đánh giá vi phạm quy định.</p>
  ];
  return <div className="policy-article-content">
      {sections.map(([id, label], index) => <section key={id} aria-labelledby={'purchase-' + id}>
        <h2 id={'purchase-' + id} tabIndex={-1}>{label}</h2>
        {content[index]}
      </section>)}
  </div>;
}

export function PurchasePolicyPage({ loadPolicy = loadPublicPurchasePolicy }) {
  const policy = useApiResource(loadPolicy);
  const { pathname, state } = useLocation();
  const productBack = purchasePolicyProductBack(pathname, state);
  return <article className="public-policies purchase-policy-page" aria-labelledby="purchase-policy-title">
    <Link className="policy-action policy-back-link" to={productBack ?? '/policies'}
      replace={Boolean(productBack)} state={{ scrollToTop: true }}
      aria-label={productBack ? 'Quay lại chi tiết sản phẩm' : undefined}>
      <ArrowLeft size={17} aria-hidden="true" /> {productBack ? 'Quay lại' : 'Tất cả chính sách'}
    </Link>
    <header className="policy-page-header">
      <h1 id="purchase-policy-title">Chính sách mua hàng</h1>
      <p>Thông tin về đặt sản phẩm, giao nhận, thanh toán, hoàn tiền, đổi sản phẩm lỗi và đánh giá tại Paw World Care.</p>
    </header>
    {policy.status === 'success' ? <PurchaseRules policy={policy.data} /> : policy.status === 'loading' ?
      <p role="status" aria-live="polite">Đang tải chính sách mua hàng…</p> :
      <div className="policy-empty-state" role="alert">
        <p>Chưa tải được chính sách mua hàng hiện hành. Vui lòng thử lại.</p>
        <button className="policy-action" type="button" onClick={policy.retry}>Thử lại</button>
      </div>}
  </article>;
}
