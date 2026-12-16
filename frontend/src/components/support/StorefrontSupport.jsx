import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUp, Ellipsis, MapPin, Phone, RotateCcw, Send, X } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useStorefrontDirectory } from '../../contexts/StorefrontDirectoryContext.jsx';
import { sendSupportChat } from '../../services/storefront-support-api.js';
import './storefront-support.css';

const suggestions = ['Đặt dịch vụ', 'Mua sản phẩm', 'Xem đơn mua hàng', 'Địa chỉ cửa hàng', 'Thú cưng không khỏe'];
const mascot = '/pwa/chatbot.webp';
const launcherHints = ['Pô giúp bạn tìm dịch vụ cho bé nhé?', 'Pô giúp bạn xem đơn hàng hoặc tìm cửa hàng.'];
const actionPaths = new Set(['/services', '/products', '/account/bookings', '/customer/product-orders', '/policies/purchase',
  '/contact#storefront-directory', '/contact', '/account/pets']);

function AssistantReply({ reply, close }) {
  return <article className="pwc-support-bubble pwc-support-bubble--assistant">
    <strong>{reply.title}</strong>
    <p>{reply.text}</p>
    {reply.serviceGroups?.length > 0 && <ul>{reply.serviceGroups.map(group =>
      <li key={group.label}><strong>{group.label}</strong> · {group.names.join(', ')}</li>)}</ul>}
    {reply.details?.length > 0 && <ul>{reply.details.map(location => <li key={location.name}>
      <strong>{location.name}</strong> · {location.address}{location.hours && <><br /><em>{location.hours}</em></>}
    </li>)}</ul>}
    {reply.note && <p><em>{reply.note}</em></p>}
    {reply.actions?.filter(action => actionPaths.has(action.href)).map(action =>
      <Link key={action.href} to={action.href} onClick={close}>{action.label}</Link>)}
  </article>;
}

export function StorefrontSupport() {
  const heading = useId();
  const shortcutsId = useId();
  const { pathname } = useLocation();
  const { contacts = {}, branches = [], aiAvailable } = useStorefrontDirectory();
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const launcher = useRef(null);
  const shortcutToggle = useRef(null);
  const log = useRef(null);
  const input = useRef(null);
  const request = useRef(null);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [useAi, setUseAi] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [hint, setHint] = useState('');

  useEffect(() => {
    if (hasOpened) return undefined;
    const timers = launcherHints.flatMap((text, index) => {
      const start = 7500 + index * 45000;
      return [
        setTimeout(() => { if (!document.hidden) setHint(text); }, start),
        setTimeout(() => setHint(''), start + 7000)
      ];
    });
    function clearHiddenHint() {
      if (document.hidden) setHint('');
    }
    document.addEventListener('visibilitychange', clearHiddenHint);
    return () => {
      timers.forEach(timer => clearTimeout(timer));
      document.removeEventListener('visibilitychange', clearHiddenHint);
    };
  }, [hasOpened]);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 240);
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    if (dialog.current?.open) dialog.current.close();
  }, [pathname]);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, pending, error]);

  useEffect(() => () => request.current?.abort(), []);

  async function send(message) {
    const question = message.trim();
    if (!question || request.current) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    request.current = controller;
    setPending(true);
    setError('');
    setDraft(question);
    const previousTopic = turns.findLast(turn => turn.reply.topic)?.reply.topic;
    try {
      const reply = await sendSupportChat({
        message: question, ...(previousTopic ? { previousTopic } : {}), useAi: Boolean(aiAvailable && useAi)
      }, controller.signal);
      setTurns(previous => [...previous.slice(-7), { question, reply }]);
      setDraft('');
    } catch (failure) {
      setError(failure?.status === 429 ? 'Bạn gửi hơi nhanh. Hãy thử lại sau ít phút.'
        : 'Chưa gửi được tin nhắn. Bạn có thể thử lại hoặc mở trang Liên hệ.');
    } finally {
      clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  function reset() {
    setTurns([]);
    setDraft('');
    setError('');
    input.current?.focus();
  }

  const showSuggestions = !pending && !error && (!turns.length || turns.at(-1).reply.topic === null);
  const hasShortcuts = Boolean(contacts.phone || contacts.zalo || contacts.facebook || branches.length);

  return <div className={'pwc-support' + (pathname === '/contact' ? ' pwc-support--contact' : '')}>
    <aside className="pwc-support-shortcuts" aria-label="Liên hệ nhanh" data-expanded={shortcutsOpen}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setShortcutsOpen(false); }}
      onKeyDown={event => {
        if (event.key === 'Escape' && shortcutsOpen) {
          setShortcutsOpen(false);
          shortcutToggle.current?.focus();
        }
      }}>
      {hasShortcuts && <>
        <button type="button" className="pwc-support-shortcut-toggle" title="Liên hệ nhanh" aria-label="Các kênh liên hệ nhanh"
          ref={shortcutToggle} aria-expanded={shortcutsOpen} aria-controls={shortcutsId}
          onClick={() => setShortcutsOpen(expanded => !expanded)}>
          {shortcutsOpen ? <X size={22} aria-hidden="true" /> : <Ellipsis size={23} aria-hidden="true" />}
        </button>
        <div className="pwc-support-shortcut-links" id={shortcutsId}>
          {contacts.phone && <a title="Gọi hỗ trợ" aria-label="Gọi hỗ trợ"
            href={'tel:' + contacts.phone.replace(/[ ()-]/g, '')}><Phone aria-hidden="true" size={20} /></a>}
          {contacts.zalo && <a title="Zalo" aria-label="Zalo" href={contacts.zalo} target="_blank" rel="noopener noreferrer">Zalo</a>}
          {contacts.facebook && <a title="Facebook" aria-label="Facebook" href={contacts.facebook} target="_blank" rel="noopener noreferrer">
            <img src="/assets/figma-public/footer-IcBaselineFacebook.svg" width={34} height={34} alt="" /></a>}
          {branches.length > 0 && <Link title="Địa chỉ cửa hàng" aria-label="Địa chỉ cửa hàng" to="/contact#storefront-directory"
            onClick={() => setShortcutsOpen(false)}><MapPin aria-hidden="true" size={21} /></Link>}
        </div>
      </>}
      {scrolled && <button type="button" title="Lên đầu trang" aria-label="Lên đầu trang" onClick={() => {
        window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        const main = document.querySelector('main');
        if (main) {
          if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
          main.focus({ preventScroll: true });
        }
      }}><ArrowUp aria-hidden="true" size={21} /></button>}
    </aside>
    {hint && <div className="pwc-support-hint" aria-hidden="true">{hint}</div>}
    <button type="button" className="pwc-support-launcher" ref={launcher} aria-haspopup="dialog"
      aria-label="Mở trợ lý Pô" onClick={() => {
        setHasOpened(true);
        setHint('');
        setShortcutsOpen(false);
        dialog.current.showModal();
        closeButton.current.focus({ preventScroll: true });
      }}>
      <img src={mascot} width={48} height={48} alt="" />
    </button>
    <dialog className="pwc-support-dialog" ref={dialog} aria-labelledby={heading} onClose={() => launcher.current?.focus()}>
      <header className="pwc-support-heading">
        <img src={mascot} width={46} height={46} alt="" />
        <div><h2 id={heading}>Pô</h2><p>Trợ lý Corgi của PawWorld</p></div>
        <button type="button" aria-label="Cuộc trò chuyện mới" disabled={pending}
          onClick={reset}><RotateCcw size={19} aria-hidden="true" /></button>
        <button ref={closeButton} type="button" aria-label="Đóng trợ lý Pô"
          onClick={() => dialog.current.close()}><X size={22} aria-hidden="true" /></button>
      </header>
      <div className="pwc-support-log" ref={log} role="log" aria-label="Cuộc trò chuyện" tabIndex={0}>
        <article className="pwc-support-welcome">
          <img src={mascot} width={76} height={76} alt="" />
          <div>
            <strong>Chào bạn! Mình là Pô — trợ lý Corgi của PawWorld 🐾</strong>
            <p>Pô có thể giúp bạn tìm dịch vụ, theo dõi đơn mua hàng hoặc xem địa chỉ cửa hàng.</p>
          </div>
        </article>
        {turns.map(({ question, reply }, index) => <div className="pwc-support-turn" key={index}>
          <p className="pwc-support-bubble pwc-support-bubble--customer">{question}</p>
          <AssistantReply reply={reply} close={() => dialog.current.close()} />
        </div>)}
        {pending && <>
          <p className="pwc-support-bubble pwc-support-bubble--customer">{draft}</p>
          <p role="status" className="pwc-support-bubble pwc-support-bubble--assistant">Pô đang tìm câu trả lời…</p>
        </>}
        {error && <p role="alert" className="pwc-support-error">{error} <Link to="/contact" onClick={() => dialog.current.close()}>Liên hệ</Link></p>}
      </div>
      {showSuggestions && <div className="pwc-support-suggestions" role="group" aria-label="Câu hỏi gợi ý">
        {suggestions.map(suggestion => <button type="button" key={suggestion} disabled={pending}
          onClick={event => {
            if (event.detail === 0) input.current?.focus();
            send(suggestion);
          }}>{suggestion}</button>)}
      </div>}
      <form className="pwc-support-compose" onSubmit={event => { event.preventDefault(); send(draft); }}>
        <label className="pwc-visually-hidden" htmlFor={heading + '-message'}>Tin nhắn</label>
        <div className="pwc-support-input">
          <input id={heading + '-message'} ref={input} maxLength={500} value={draft} readOnly={pending}
            placeholder="Bạn cần giúp gì?" onChange={event => setDraft(event.target.value)} />
          <button type="submit" aria-label="Gửi tin nhắn" disabled={!draft.trim() || pending}>
            <Send size={19} aria-hidden="true" /></button>
        </div>
        {aiAvailable && <label className="pwc-support-consent"><input type="checkbox" checked={useAi}
          onChange={event => setUseAi(event.target.checked)} /> Dùng Gemini khi Pô cần hiểu thêm câu hỏi</label>}
        <p>{aiAvailable ? 'Gemini chỉ nhận từ khóa hỗ trợ. ' : ''}Tránh gửi thông tin riêng tư. <Link to="/policies/privacy" onClick={() => dialog.current.close()}>Chính sách bảo mật</Link></p>
      </form>
    </dialog>
  </div>;
}
