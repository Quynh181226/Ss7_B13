# Quy ước dự án Đặt phòng họp

- Chữ trên giao diện và lời báo lỗi viết bằng tiếng Việt; tên biến, hàm, file bằng tiếng Anh.
- Nút chính màu #b3121b, bo góc 8px.
- Ngày hiện dạng `Thứ Hai, 14/12`; dữ liệu API và cơ sở dữ liệu giữ `YYYY-MM-DD`.
- Danh sách phòng và lịch trình bày bằng thẻ, không dùng bảng.
- Không xóa dòng lịch đặt: hủy thì ghi `cancelled_at`; đổi lịch thì hủy dòng cũ và thêm dòng mới.
- Lịch đã hủy không hiện và không giữ chỗ.
- Hủy lịch phải hỏi xác nhận.
- Chưa được yêu cầu thì không commit.
