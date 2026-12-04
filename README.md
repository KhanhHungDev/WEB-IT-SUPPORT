# IT Support Demo

Ứng dụng quản lý tài sản, kho IT, bàn giao và theo dõi hạn bằng React, Django và SQLite. Dữ liệu minh họa được sinh từ mã nguồn khi thiết lập lần đầu.

## Mở trên Windows

Cài Python trước. Mở PowerShell trong thư mục giải nén và chuẩn bị môi trường một lần.

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Nhấp đúp **Mo IT SUPPORT.cmd** để mở trình duyệt, hoặc chạy `.\.venv\Scripts\python.exe server.py` trong PowerShell. Địa chỉ demo là http://127.0.0.1:8091/.

Trong màn hình thiết lập, đặt mật khẩu ít nhất 12 ký tự cho tài khoản quản trị cục bộ `admin` và giữ tùy chọn **Nạp dữ liệu giả để kiểm thử**. SQLite và nhật ký được tạo trong `demo-instance/` trên máy của bạn. Tải về mã nguồn để chạy demo cục bộ.

## Dữ liệu để xem thử

| Khu vực | Nội dung mẫu |
| --- | --- |
| Tài sản | `DEMO-01` Máy chủ mẫu 01, `DEMO-02` Máy tính mẫu 01, `DEMO-03` Máy in mẫu 01 |
| Kho IT | `DEMO-04` Cáp mạng mẫu, tồn 24 |
| Giao nhận | Hồ sơ giao máy in cho Phòng Hành chính mẫu và ghi nhận trả lại |
| Theo dõi hạn | Chứng chỉ SSL mẫu của `demo.example`, cùng mốc bảo hành trên hồ sơ thiết bị |

React và phông chữ đi kèm có tệp giấy phép trong `prototype/vendor/` và `prototype/fonts/`.
