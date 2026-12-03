# Quy tắc kỹ thuật database

Áp dụng khi thay đổi model/store, đọc/ghi nghiệp vụ, index, validator, transaction hoặc migration. Đọc package architecture và README của domain. Với skill PWC đang cài, dùng cả hai MongoDB companion skill ở checkout chính.

Bắt đầu từ SHA được xác minh. Đọc source và đo trên replica set disposable với dữ liệu tổng hợp. Việc lấy metadata hoặc chạy trên database thật cần phạm vi và quyền riêng. Chỉ chạy CLI sau khi đọc entry point, xác định cơ chế truyền URI và xác nhận đích test. Cấu hình provider test qua stub. Gắn bằng chứng với baseline và candidate, ghi các giới hạn chưa xác minh.

## Hợp đồng thiết kế và kiểm chứng

R01. Mỗi collection/aggregate thay đổi phải có hợp đồng: mục đích, physical name/factory, runtime gates, source of truth, writer hợp lệ, reader, keys/unique scope, cardinality, ID/BSON types, embedded data, snapshot/current copy/derived values, lifecycle/retention và legacy support.

Với alias hoặc kiểu ID cũ, ghi riêng kiểu BSON, định danh qua API, conversion thật ở từng reader và khóa theo state/channel. Chỉ rõ cardinality do DB hay service cưỡng chế. Kiểm kê tên vật lý cần đi cùng hợp đồng ngữ nghĩa này.

R02. Nhúng khi dữ liệu thuộc aggregate, thường đọc/ghi cùng và có giới hạn rõ; tham chiếu khi có vòng đời độc lập hoặc cardinality/tăng trưởng đòi hỏi. Không lấy số 100 phần tử hay số collection làm quy luật cứng. Không ép toàn MongoDB thành 3NF. Nếu phát biểu dạng chuẩn, phải nêu quan hệ logic, mọi khóa ứng viên đã biết, FD có căn cứ và phần chưa chứng minh.

R03. Mọi bản sao hiện hành cần source of truth, chủ thể được cập nhật, cơ chế đồng bộ và phép phát hiện lệch. Snapshot giao dịch cần thời điểm chốt, provenance/version, reader và quyền thay đổi. Không cập nhật tên/giá lịch sử theo master mới. Không mặc định trường tên snapshots là immutable; care instructions có thể là trạng thái có phiên bản.

R04. Tách schema/storage contract version, entity version dùng CAS, policy version và allocation version theo mục đích. Không đổi tên hoặc trộn chúng chỉ để đồng nhất hình thức. Giữ physical collection identity và BSON compatibility trừ khi có lý do, migration và kế hoạch đọc cũ/mới.

R05. Tiền dùng integer VND hợp lệ trong giới hạn an toàn; tỷ lệ và rounding có đơn vị rõ. Phân biệt booking thương mại, customer visit, execution shift, order line, payment và payroll credit. Tổng gross/discount/net phân bổ phải bảo toàn; refund không vượt phần được phép theo chính sách và khoản thực thu. Không dùng approximation pattern cho tiền. Không tự sáng tác chính sách để làm test xanh.

R06. Ghi rõ múi giờ, instant/date-only và biên khoảng thời gian. Kiểm tra mốc notice/cutoff, ca nối tiếp và overlap; dùng clock có thể kiểm soát trong test. Giữ chính sách thời gian hiện hành đã được xác minh, không bulk-convert dữ liệu theo phỏng đoán.

R07. Với mỗi invariant, chỉ rõ ai thực thi: input validator, Mongoose document/update validation, native MongoDB validator, unique/partial index, CAS, guard hay transaction. Mọi writer Mongoose/native/worker/import/migration liên quan đều phải tuân hợp đồng. Unique không phải Mongoose validator; raw driver không tự chạy middleware/casting Mongoose. Đọc actual options và kiểm writer có validate thủ công trước raw insert.

R08. Transaction giữ tính nguyên tử, không tự tạo predicate nghiệp vụ còn thiếu. Đặt guard/CAS ở đúng aggregate/tài nguyên tranh chấp, kiểm matchedCount và truyền session đúng. Không chạy Promise.all/Promise.allSettled để song song các DB operations trong cùng transaction/session. Test cạnh tranh phải dùng các request/session riêng, không vi phạm quy tắc này.

R09. Idempotency có actor/operation/key, fingerprint, trạng thái kết quả và unique enforcement phù hợp. Phân biệt cùng key/cùng payload, cùng key/khác payload, key khác/cùng business source, duplicate callback, callback khác/cùng bank reference và out-of-order event. Không tuyên bố exactly-once chỉ nhờ một command key.

R10. Callback transaction có thể chạy lại: không đặt side effect ngoài DB không idempotent trong đó. Tái dùng command/event/outbox hiện có khi phù hợp; không thêm hạ tầng mới theo thói quen. Timeout provider là trạng thái chưa biết khi chưa chứng minh thất bại; giữ correlation reference để reconcile.

R11. State transitions phải thống nhất trên create/update/approve/cancel/expire/return/refund/complete/retry và mọi channel. Điều kiện pet occupancy cần xét các domain dùng cùng pet; nhân viên không trùng lịch không đồng nghĩa pet không trùng lịch. Paid state và số tiền thực thu không được suy chỉ từ phương thức thanh toán ban đầu.

R12. Mỗi index đề xuất phải gắn query thật: filter/sort/projection/limit/pagination/collation, partial predicate, multikey, cardinality và phân bố. Tách index phục vụ correctness khỏi performance. Không xóa unique/TTL/constraint index chỉ vì chưa thấy dùng trong một workload hoặc để đạt “tối đa 20 index”. Đo write/storage cost cùng read benefit.

R13. Phân biệt schema/index khai báo, provision path, readiness/assertion và metadata thực tế. Giữ autoCreate/autoIndex theo chính sách deployment; không bật chúng để che thiếu provision trong test. Không hạ strict/error hiện có thành warn theo khuyến nghị chung. Validator mới phải xét dữ liệu legacy và rollback; chỉ tighten sau preflight đúng phạm vi.

R14. Array/document có giới hạn theo nghiệp vụ và kích thước; số dư/dữ liệu dẫn xuất có reconciliation. Retention/TTL phải theo loại dữ liệu; không làm mất receipt/evidence hoặc dấu chống lặp còn cần thiết để xử lý callback muộn. Không giới hạn lịch sử rồi biến khách đã thanh toán đầy đủ thành bị khóa dịch vụ.

R15. Ownership, phân quyền, select/projection và bảo vệ PII áp dụng cả raw readers/writers. Soft delete/archive/stop phải định nghĩa ảnh hưởng tới reference và booking đang hoạt động. Không xem master inactive là orphan; không xóa snapshot để “dọn dữ liệu”.

R16. Migration mặc định plan/inspect trong môi trường được phép, bounded batches, preconditions, checkpoint/manifest, idempotent retry, stop conditions, postchecks và recovery. Đọc entry point trước khi chạy: dry-run vẫn có thể kết nối remote; ensure-indexes hiện không phải dry-run.

R17. Rollback code không đồng nghĩa xóa dữ liệu phát sinh sau migration. Nếu không đảo ngược an toàn, nêu restore hoặc forward-fix và diễn tập; bảo toàn lịch sử tài chính, payment references, keys và BSON.

R18. Thay đổi được nghiệm thu bằng hành vi nghiệp vụ và trạng thái cuối, không chỉ test helper giống implementation. Dùng tests có thể bắt regression thực; không thêm framework thứ hai nếu Jest hiện tại đủ.

R19. Không đổi public API/DTO không cần thiết; khi thay phải rà customer/staff/admin/sitter readers, worker và legacy adapter. Giữ boundaries routes -> controllers -> services -> persistence và checker hiện hành; không làm yếu checker để qua gate.

R20. Mọi kết luận/chấm điểm phải gắn SHA, môi trường và evidence. Chưa chạy thì ghi chưa chạy; synthetic không chứng minh production. Reviewer được quyền kết luận chưa đạt mục tiêu.

## Hồ sơ thay đổi database

| Thay đổi | Bằng chứng cần có khi review |
| --- | --- |
| Collection, ownership, reference | Cập nhật inventory với tên vật lý, writer và reader. Ghi riêng khai báo, đăng ký theo profile và metadata đã provision. Bản audit dữ liệu phải giới hạn phạm vi đọc và cho biết phần chưa kiểm được. |
| Booking, lịch, tiền, snapshot | Ghi nguồn policy, thời điểm chốt, khóa, BSON và guard. Test dữ liệu hợp lệ, kiểu cũ và lỗi thật, cùng session cạnh tranh nếu có. |
| Thêm hoặc bỏ index, sửa truy vấn chậm | Ghi đủ query shape và workload. Đối chiếu index thật, explain, chi phí ghi và kích thước. Chạy baseline và candidate cùng dataset và cấu hình. Bỏ index cần kiểm correctness, TTL, query hiếm và đường rollback. |
| Migration hoặc thay đổi retention | Chốt điều kiện chạy, giới hạn, checkpoint, thứ tự deploy, kiểm tra sau chạy và cách phục hồi. Diễn tập metadata và BSON trên replica set cô lập. Phạm vi dữ liệu có nguy cơ mất cần quyết định của chủ dự án. |
| Deploy và readiness | Tách bước tạo index/validator khỏi startup. Kiểm profile có và thiếu storage, index sai, ràng buộc native, lần provision thứ hai và lỗi topology. Readiness chỉ được ghi PASS trong phạm vi đã chạy. |

Reviewer kiểm bằng chứng theo SHA hoặc digest, kiểm lại phép thử đại diện và giữ nguyên trọng số rubric. Bộ kiểm metadata hoặc báo cáo aggregate không cấp quyền sửa dữ liệu thật. Mặc định dùng checker, Jest và replica set dùng một lần có sẵn của dự án.

Khi thay đổi persistence, chạy `node scripts/database/inventory-storage-profiles.js --verify` từ backend. Runner chỉ dựng MongoDB disposable. Nó so các tên đăng ký, composition, provision và trạng thái readiness với [ma trận profile](phase-3-storage-profiles.csv), trả mã khác 0 khi drift. Nếu thay đổi có chủ đích, cập nhật cùng lúc ma trận, hợp đồng owner/reader/writer/khóa/ID, lý do vòng đời và fixture đại diện. Ô trống là storage ngoài coverage materialization của profile, vẫn cần lý do trong hợp đồng. Công cụ này không duyệt thay đổi nghiệp vụ hay phát hiện mọi store tạo qua đường lazy runtime.

Nếu đổi index/validator, kiểm cả metadata đúng và metadata drift. Dùng truy vấn thật, fixture tương thích, đối chứng khi bật/tắt profile và kết quả provision lặp. Với audit, ghi chỗ predicate hoặc shape còn bỏ qua dù đã CHECKED. Rà đường dẫn tài liệu, architecture checker và integration suite tương ứng trong cùng lượt review.

Mỗi rule audit cần fixture lỗi mục tiêu, đối chứng hợp lệ và kỳ vọng kết quả của chính rule, kể cả khi có rule khác cùng đọc source. Kiểm audit giữ document và metadata. Khi index giảm latency đọc nhưng làm ghi, contention hay throughput xấu đi đáng kể, giữ index ngoài runtime cho tới khi có căn cứ trong ngân sách nghiệp vụ.

## Nghiệm thu

Trước mỗi commit, chạy trình duyệt trên đúng candidate với vai trò, luồng và trạng thái liên quan theo AGENTS.md. Lưu kết quả thực tế cùng version/diff, môi trường và fixtures tổng hợp. Chạy architecture, lint, test và build theo phạm vi. Reviewer độc lập phải kiểm đúng candidate và evidence trước khi xác nhận nghiệm thu.
