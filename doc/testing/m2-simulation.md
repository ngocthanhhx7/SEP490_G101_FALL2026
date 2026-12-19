# Kết quả mô phỏng M2 trên dữ liệu tổng hợp

Chạy `npm run --silent matching:simulate -- 32` trong `backend/` với Node 24.22.1 trên Windows. [Fixture grid-1](../../backend/scripts/m2/fixture.js) gồm 32 ngày độc lập từ 01/01/2030, mỗi ngày 24 yêu cầu và 8 người. PWC dùng trọng số mẫu 30/25/20/15/10. Không đọc cấu hình vận hành. Không gọi nhà cung cấp, truy cập cơ sở dữ liệu hay gửi lời mời.

**Survey32 xếp ít hơn PWC một ca trong cả hai kịch bản.** Chênh lệch trung bình theo ngày là −0,0313 ca. Khoảng bootstrap 95% khi mời nhóm là [−0,0938, 0] và khi chọn top 1 là [−0,2188, 0,125]. Với lịch hỏng khi tăng ETA 30% và kéo dài từng ca 8 phút, hai chênh lệch tương ứng là +0,0313 [0, 0,0938] và −0,25 [−0,5, 0] lịch người-ngày. Khoảng tính bằng 1.000 lần lấy mẫu lại các cặp ngày có hoàn lại. Mẫu nhỏ, không đủ kết luận cải thiện hay đặt ngưỡng triển khai.

## Cách đọc

- [Mô phỏng](../../backend/scripts/m2/simulation.js) dùng điểm thô, cách phá hòa của [xếp hạng vận hành](../../backend/src/services/sitter-matching/operational-ranker.service.js) và quy tắc vòng mời tự động đầu trong [dịch vụ điều phối](../../backend/src/services/employee-scheduling/employee-dispatch.service.js). Mời tối đa 5 người và thêm các ứng viên bằng điểm ở vị trí 5. Phản hồi sớm nhất thắng. Mỗi cặp người và yêu cầu có 55% cơ hội phản hồi và 6% xác suất hủy nếu nhận, lấy mẫu trước xếp hạng. Hủy ngay, không chiếm chỗ. Không mô phỏng vòng tiếp theo, timeout thực, giao dịch, tranh chấp đồng thời hoặc luồng chỉ định.
- Đối chứng top 1 giả định luôn nhận và không hủy. Mỗi chính sách dùng cùng yêu cầu, phản hồi tiềm năng và ma trận bất đối xứng. Các ca đã nhận tác động đến lựa chọn sau đó. Kiểm tra kỹ năng và `planInsertion` trước xếp hạng và lúc nhận, giả định các điều kiện tài khoản và nghiệp vụ khác đã thỏa. Nếu thiếu dữ liệu probe cho một người thì giữ cả danh sách PWC.
- Các cột lần lượt đếm ca xếp được, yêu cầu không có ứng viên, không phản hồi, hủy và tổng phút phục vụ. Yêu cầu khả thi bằng 768 trừ số không có ứng viên. ETA/ca là phút tuyến thô gồm đi và về. Tăng/ca là phút tuyến tăng trung bình có đệm và bàn giao. Hỏng đếm lịch người-ngày không còn khả thi khi tăng đồng thời ETA và thời lượng như trên, tách khỏi ba tình huống H.
- Ba cột cuối đếm thay đổi so với PWC về người đứng đầu, thành viên nhóm đầu kể cả hòa, và kết quả (mã người hoặc trạng thái), gồm hiệu ứng dây chuyền. JSON còn có tải theo số ca mỗi người-ngày, tỷ lệ thiếu và khoảng bất định cho từng phiên bản.
- Mọi phiên bản có 0 vi phạm lịch trước khi tăng tải và 0 đánh giá thiếu. Survey32 khi mời nhóm có 8, 54, 129, 55, 10 người-ngày tương ứng với 0 đến 4 ca. Khi đổi sang bộ mẫu Survey32B, 1/768 kết quả mời nhóm (0,13%) và 30/768 kết quả top 1 (3,91%) thay đổi so với Survey32.
- Độ trễ đo trực tiếp từ lúc xử lý từng yêu cầu tới khi cập nhật lịch và kết quả trong bộ nhớ, có lọc, tính điểm và mô phỏng nhận. So sánh tắt với tính thêm Survey32 giữ quyết định PWC, đảo thứ tự hai lượt theo ngày, cache V riêng từng lượt. Không tính dựng fixture và mẫu đầu ngày, thống kê cuối ngày, HTTP, mạng hoặc DB. Số đo phụ thuộc máy và tải tại thời điểm chạy. Chưa đo độ trễ production.

## Mời nhóm

p50/p95 khi tắt là 0.0706/0.1942 ms, khi tính thêm Survey32 là 1.913/5.9329 ms.

| Bản | Xếp | Thiếu người | Im lặng | Hủy | Phút | ETA/ca | Tăng/ca | Hỏng | Δ đầu | Δ nhóm | Δ kết quả |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| PWC | 518 | 159 | 61 | 30 | 28980 | 14.17 | 44.02 | 37 | 0 | 0 | 0 |
| Lab | 518 | 160 | 60 | 30 | 29010 | 14.16 | 44.05 | 37 | 66 | 29 | 7 |
| Survey32 | 517 | 159 | 62 | 30 | 28950 | 14.19 | 44.06 | 38 | 69 | 51 | 21 |
| MainOnly | 517 | 159 | 62 | 30 | 28950 | 14.21 | 44.12 | 38 | 71 | 47 | 18 |
| E15 | 517 | 159 | 62 | 30 | 28950 | 14.25 | 44.14 | 39 | 107 | 64 | 27 |
| NoH | 518 | 159 | 61 | 30 | 29010 | 14.19 | 44.03 | 38 | 39 | 43 | 17 |
| NoC | 517 | 159 | 62 | 30 | 28920 | 14.16 | 44.04 | 39 | 70 | 55 | 25 |
| Survey8 | 517 | 159 | 62 | 30 | 28950 | 14.19 | 44.06 | 38 | 72 | 54 | 21 |
| Survey128 | 517 | 159 | 62 | 30 | 28950 | 14.19 | 44.06 | 38 | 67 | 53 | 21 |
| Survey32B | 518 | 159 | 61 | 30 | 28980 | 14.18 | 44.04 | 38 | 68 | 56 | 22 |
| Duration45 | 517 | 159 | 62 | 30 | 28950 | 14.19 | 44.06 | 38 | 70 | 52 | 21 |

## Top 1 luôn nhận

p50/p95 khi tắt là 0.0971/0.1879 ms, khi tính thêm Survey32 là 2.6935/8.5303 ms.

| Bản | Xếp | Thiếu người | Im lặng | Hủy | Phút | ETA/ca | Tăng/ca | Hỏng | Δ đầu | Δ nhóm | Δ kết quả |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| PWC | 604 | 164 | 0 | 0 | 33900 | 7.76 | 31.85 | 52 | 0 | 0 | 0 |
| Lab | 601 | 167 | 0 | 0 | 33750 | 7.95 | 32.11 | 43 | 89 | 99 | 89 |
| Survey32 | 603 | 165 | 0 | 0 | 33870 | 7.94 | 32.14 | 44 | 93 | 112 | 93 |
| MainOnly | 601 | 167 | 0 | 0 | 33750 | 7.96 | 32.11 | 43 | 95 | 104 | 95 |
| E15 | 604 | 164 | 0 | 0 | 33960 | 8.32 | 32.67 | 40 | 169 | 193 | 169 |
| NoH | 604 | 164 | 0 | 0 | 33900 | 7.59 | 31.51 | 52 | 47 | 63 | 47 |
| NoC | 602 | 166 | 0 | 0 | 33810 | 8.00 | 32.20 | 45 | 107 | 116 | 107 |
| Survey8 | 606 | 162 | 0 | 0 | 34050 | 7.86 | 31.91 | 45 | 101 | 114 | 101 |
| Survey128 | 603 | 165 | 0 | 0 | 33870 | 7.93 | 32.10 | 44 | 100 | 108 | 100 |
| Survey32B | 604 | 164 | 0 | 0 | 33930 | 7.92 | 32.01 | 45 | 107 | 119 | 107 |
| Duration45 | 603 | 165 | 0 | 0 | 33870 | 7.94 | 32.14 | 44 | 93 | 111 | 93 |
