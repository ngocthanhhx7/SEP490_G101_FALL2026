# Shared constants

`service-tasks` chứa giới hạn số việc và độ dài tên việc dùng chung cho form Admin và DTO danh mục công khai. Backend kiểm tra lại các giới hạn này khi lưu.

`service-locations` defines the existing HOME/FACILITY/OUTDOOR labels for Admin location configuration. `common-messages` defines shared R3 messages such as `MSG01`. `incident-fields` holds the shared Vietnamese labels for incident categories, urgencies, severities, states, and reporter roles used across incident report, list, and detail pages. Constants contain values only; transport belongs to services.

`common-messages` also holds MSG02, MSG03 and MSG12. `registration-messages` maps the field error codes of the registration API (`MSG01`, `MSG02`, `MSG03`, `MSG05`, `MSG12`, `BIRTH_DATE_INVALID`, `BIRTH_DATE_FUTURE`, `GENDER_INVALID`, `OTP_FORMAT`) to the text shown under each field. `storefront-directory-messages` holds shared R3 validation text for storefront contact and shop settings (`MSG195`).
