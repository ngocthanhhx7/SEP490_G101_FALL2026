import { APPLICATION_DOCUMENT_LABELS } from '../../constants/application-documents.js';
import { COMMON_MESSAGES, MSG01 } from '../../constants/common-messages.js';
import { normalizeRegistrationContact, normalizeSignUpPhone } from '../../services/customer-registration-api.js';
import { vietnamToday } from '../../utils/birth-date.js';
import { Link } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { Button, Notice } from '../../components/ui/index.js';
import { ApiError } from '../../services/api-client.js';
import { sitterApplicationApi } from '../../services/sitter-application-api.js';
import './sitter-application.css';
import { useApiResource } from '../../hooks/useApiResource.js';
import { loadPublicCatalog } from '../../services/public-catalog-api.js';
import { useRegistrationPolicies } from '../../contexts/PublicPolicyContext.jsx';
import { PolicyContextLinks } from './policies/PolicyLinks.jsx';
import { ApplicationIdentityChoice } from './ApplicationIdentityChoice.jsx';
import { ApplicationImagePreview } from './ApplicationImagePreview.jsx';
import { RegistrationStepper } from './registration/RegistrationStepper.jsx';
import { resolveInitialSplitName, validateStructuredName } from '../../utils/person-name.js';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_SUPPORTING_FILES = 5;
const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png']);
const MSG40_EMAIL = 'Email này đã thuộc về một tài khoản. Vui lòng dùng email khác.';
const MSG40_PHONE = 'Số điện thoại này đã thuộc về một tài khoản. Vui lòng dùng số điện thoại khác.';
const MSG39 = 'Bạn phải đủ 18 tuổi để trở thành người chăm sóc thú cưng.';
const MSG49 = 'Mỗi tệp phải là ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel.';
const CONFLICT_FIELD_LABELS = {
  phone: 'số điện thoại',
  email: 'email',
  identityNumber: 'số CCCD'
};

const SITTER_STEPS = ['Thông tin cá nhân', 'Công việc mong muốn', 'Giấy tờ và gửi hồ sơ'];
// Field order drives which error is focused first; the value is the phase that owns the field.
const FIELD_TARGETS = [
  ['familyAndMiddleName', 'sitter-applicant-familyAndMiddleName', 0],
  ['givenName', 'sitter-applicant-givenName', 0],
  ['contactValue', 'sitter-applicant-contactValue', 0],
  ['phone', 'sitter-applicant-phone', 0],
  ['dateOfBirth', 'sitter-applicant-dateOfBirth', 0],
  ['gender', 'sitter-applicant-gender', 0],
  ['residence', 'sitter-applicant-residence', 0],
  ['identityNumber', 'sitter-applicant-identityNumber', 0],
  ['identityIssuedOn', 'sitter-applicant-identityIssuedOn', 0],
  ['identityIssuedBy', 'sitter-applicant-identityIssuedBy', 0],
  ['employmentType', 'sitter-applicant-employmentType', 1],
  ['services', 'sitter-applicant-services', 1],
  ['areas', 'sitter-applicant-areas', 1],
  ['experience', 'sitter-applicant-experience', 1],
  ['identityFile', 'sitter-applicant-id-file', 2],
  ['identityBackFile', 'sitter-applicant-back-file', 2],
  ['portraitFile', 'sitter-applicant-portrait-file', 2],
  ['supportingFiles', 'sitter-applicant-supporting-files', 2],
  ['files', 'sitter-applicant-id-file', 2],
  ['agreement', 'sitter-agreement', 2]
];
const PHASE_FIRST_TARGET = ['sitter-applicant-familyAndMiddleName', 'sitter-applicant-employmentType', 'sitter-applicant-id-file'];

function isValidImageFile(file) {
  return Boolean(file && ACCEPTED_TYPES.has(file.type) && file.size > 0 && file.size <= MAX_FILE_BYTES);
}

function reapplyMessage(date) {
  return date
    ? 'Bạn có thể nộp lại từ ' + date + '.'
    : 'Hồ sơ trước chưa đủ 30 ngày kể từ ngày bị từ chối. Vui lòng ứng tuyển lại sau.';
}

function formatVietnamTime(value) {
  if (typeof value !== 'string') return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
  return parts.hour && parts.minute ? `${parts.hour}:${parts.minute}` : null;
}

function lines(value) {
  return [
    ...new Set(
      value
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  ];
}

function errorMessage(error, passport) {
  if (error?.code === 'POLICY_NOT_AVAILABLE') return 'Chính sách đăng ký đã thay đổi hoặc chưa có hiệu lực. Vui lòng tải lại trang và xác nhận chính sách hiện hành.';
  if (error?.code === 'INTAKE_VERIFICATION_REQUIRED') return 'Phiên nộp hồ sơ đã hết hạn. Hãy tải lại biểu mẫu trước khi thử lại.';
  if (error?.code === 'APPLICATION_RATE_LIMITED') {
    const timeText = formatVietnamTime(error.retryAfterAt);
    return timeText
      ? `Bạn đã gửi quá nhiều hồ sơ. Vui lòng thử lại sau ${timeText}.`
      : 'Bạn đã gửi quá nhiều hồ sơ. Vui lòng thử lại sau.';
  }
  if (error?.code === 'APPLICATION_SUBMISSION_UNAVAILABLE' || error?.code === 'CONTACT_UNAVAILABLE') {
    return 'Chưa thể tiếp nhận hồ sơ với thông tin này. Nếu bạn đã nộp hồ sơ, vui lòng chờ Paw World gọi điện hoặc liên hệ Paw World.';
  }
  if (error?.code === 'UNAUTHENTICATED' || error?.code === 'CSRF_UNAVAILABLE') return 'Phiên đăng nhập cần được xác nhận lại. Vui lòng đăng nhập rồi mở lại hồ sơ.';
  if (error?.code === 'MEDIA_QUOTA_EXCEEDED') return 'Tài khoản đã đạt giới hạn lưu trữ 20 ảnh. Vui lòng liên hệ PawWorld để được hỗ trợ.';
  if (error?.code === 'INVALID_DOCUMENT') return MSG49;
  if (error?.code === 'PROVIDER_UNAVAILABLE')
    return 'Chưa thể tải giấy tờ lên kho riêng tư. Hồ sơ chưa được gửi; vui lòng thử lại sau.';
  if (error?.code === 'AGE_REQUIREMENT_NOT_MET') return MSG39;
  if (error?.code === 'APPLICATION_ALREADY_PENDING') {
    const label = passport && error.conflictField === 'identityNumber' ? 'số hộ chiếu' : CONFLICT_FIELD_LABELS[error.conflictField];
    return label
      ? `Hồ sơ dùng ${label} này vẫn đang được xét duyệt.`
      : 'Hồ sơ dùng thông tin liên hệ hoặc số giấy tờ này vẫn đang được xét duyệt.';
  }
  if (error?.code === 'REAPPLY_NOT_AVAILABLE') {
    return reapplyMessage(error.reapplyDate);
  }
  if (error?.code === 'VALIDATION_FAILED')
    return 'Một số thông tin chưa hợp lệ. Hãy kiểm tra lại các trường bắt buộc.';
  if (error?.code === 'FORBIDDEN')
    return 'Yêu cầu không được chấp nhận. Hãy tải lại trang rồi thử lại.';
  if (error?.code === 'NETWORK_ERROR' || error?.code === 'TIMEOUT') {
    return 'Chưa nhận được phản hồi từ máy chủ. Đừng gửi hồ sơ mới; hãy thử lại với cùng thông tin để đối soát kết quả.';
  }
  return 'Chưa thể gửi hồ sơ. Vui lòng thử lại sau.';
}

function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Whole years between a YYYY-MM-DD birth date and today (both Vietnam calendar days). */
function ageOn(birthDate, today) {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

function validate({
  familyAndMiddleName,
  givenName,
  contactValue,
  phone,
  dateOfBirth,
  gender,
  residence,
  identityNumber,
  identityIssuedOn,
  identityIssuedBy,
  experience,
  services,
  areas,
  passport,
  identityFile,
  identityBackFile,
  portraitFile,
  supportingFiles,
  employmentType
}) {
  const errors = {};
  const today = vietnamToday();
  if (!employmentType) errors.employmentType = MSG01;
  else if (!['FULL_TIME', 'PART_TIME'].includes(employmentType)) errors.employmentType = 'Chọn toàn thời gian hoặc bán thời gian.';
  const nameResult = validateStructuredName({ familyAndMiddleName, givenName }, { maxTotal: 100, lettersOnly: false });
  if (nameResult.errors.familyAndMiddleName) errors.familyAndMiddleName = nameResult.familyAndMiddleName ? nameResult.errors.familyAndMiddleName : MSG01;
  if (nameResult.errors.givenName) errors.givenName = nameResult.givenName ? nameResult.errors.givenName : MSG01;
  if (!contactValue.trim()) errors.contactValue = MSG01;
  else if (!normalizeRegistrationContact('EMAIL', contactValue)) errors.contactValue = COMMON_MESSAGES.MSG02;
  if (!(phone ?? '').trim()) errors.phone = MSG01;
  else if (!normalizeSignUpPhone(phone)) errors.phone = COMMON_MESSAGES.MSG03;
  const birthValid = isRealDate(dateOfBirth);
  if (!dateOfBirth) errors.dateOfBirth = MSG01;
  else if (!birthValid) errors.dateOfBirth = 'Ngày sinh không hợp lệ.';
  else if (dateOfBirth > today) errors.dateOfBirth = 'Ngày sinh không được sau ngày hôm nay.';
  else if (ageOn(dateOfBirth, today) < 18) errors.dateOfBirth = MSG39;
  if (!gender) errors.gender = MSG01;
  else if (!['Nam', 'Nữ', 'Khác'].includes(gender)) errors.gender = 'Chọn giới tính theo giấy tờ.';
  if (!residence.trim()) errors.residence = MSG01;
  else if (residence.trim().length > 500 || /[\r\n]/.test(residence.trim())) errors.residence = 'Nơi cư trú tối đa 500 ký tự, trên một dòng.';
  if (!identityNumber.trim()) errors.identityNumber = MSG01;
  else if (!/^[A-Z0-9]{8,20}$/.test(identityNumber.normalize('NFKC').replace(/[\s-]/g, '').toUpperCase()))
    errors.identityNumber = 'Số CCCD hoặc hộ chiếu gồm 8 đến 20 chữ hoặc số.';
  if (!identityIssuedOn) errors.identityIssuedOn = MSG01;
  else if (!isRealDate(identityIssuedOn) || identityIssuedOn > today || (birthValid && !errors.dateOfBirth && identityIssuedOn < dateOfBirth))
    errors.identityIssuedOn = 'Ngày cấp phải hợp lệ, không trước ngày sinh và không sau hôm nay.';
  if (!identityIssuedBy.trim()) errors.identityIssuedBy = MSG01;
  else if (identityIssuedBy.trim().length > 500 || /[\r\n]/.test(identityIssuedBy.trim())) errors.identityIssuedBy = 'Nơi cấp tối đa 500 ký tự, trên một dòng.';
  if (!experience.trim()) errors.experience = MSG01;
  else if (experience.trim().length < 10 || experience.trim().length > 2000)
    errors.experience = 'Mô tả kinh nghiệm từ 10 đến 2.000 ký tự.';
  if (!lines(services).length)
    errors.services = MSG01;
  else if (lines(services).length > 30 || lines(services).some(value => value.length > 80))
    errors.services = 'Chọn tối đa 30 dịch vụ, mỗi mục tối đa 80 ký tự.';
  if (!lines(areas).length)
    errors.areas = MSG01;
  else if (lines(areas).length > 10 || lines(areas).some(value => value.length > 80))
    errors.areas = 'Tối đa 10 khu vực, mỗi khu vực tối đa 80 ký tự.';
  if (!identityFile)
    errors.identityFile = passport ? 'Chọn ảnh trang thông tin hộ chiếu.' : 'Chọn ảnh mặt trước CCCD.';
  if (!passport && !identityBackFile) errors.identityBackFile = 'Chọn ảnh mặt sau CCCD.';
  if (!portraitFile) errors.portraitFile = 'Chọn ảnh chân dung.';
  if (supportingFiles.length > MAX_SUPPORTING_FILES)
    errors.supportingFiles = `Tối đa ${MAX_SUPPORTING_FILES} giấy tờ bổ sung.`;
  for (const [field, file] of [
    ['identityFile', identityFile], ['identityBackFile', identityBackFile],
    ['portraitFile', portraitFile], ...supportingFiles.map(file => ['supportingFiles', file])
  ]) {
    if (file && !isValidImageFile(file)) {
      errors[field] = MSG49;
    }
  }
  return errors;
}

export function SitterApplicationPage({
  api = sitterApplicationApi,
  initialValues, uploadsAvailable = api.uploadsAvailable, reapplyBlocked = false, reapplyDate, onRefreshApplication
}) {
  const policies = useRegistrationPolicies();
  const [agreementKey, setAgreementKey] = useState('');
  const catalog = useApiResource(loadPublicCatalog);
  const initialName = resolveInitialSplitName(initialValues);
  const [form, setForm] = useState({
    familyAndMiddleName: initialName.familyAndMiddleName,
    givenName: initialName.givenName,
    contactChannel: 'EMAIL',
    contactValue: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    residence: '',
    identityNumber: '',
    identityIssuedOn: '',
    identityIssuedBy: '',
    experience: '',
    services: '',
    areas: '',
    employmentType: '',
    ...initialValues
  });
  const [identityKind, setIdentityKind] = useState('CCCD');
  const passport = identityKind === 'PASSPORT';
  const [identityFile, setIdentityFile] = useState(null);
  const [identityBackFile, setIdentityBackFile] = useState(null);
  const [portraitFile, setPortraitFile] = useState(null);
  const [imageIssues, setImageIssues] = useState(new Map());
  const [supportingFiles, setSupportingFiles] = useState([]);
  const [supportingFileRejection, setSupportingFileRejection] = useState(null);
  const [uploadedDocuments, setUploadedDocuments] = useState(null);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState(false);
  const [phase, setPhase] = useState(0);
  const [focusRequest, setFocusRequest] = useState(0);
  const pendingFocusId = useRef(null);
  const formRef = useRef(null);
  const idempotencyKey = useRef(null);
  const serverErrorsToFocus = useRef(null);
  // Focus after the owning phase is shown; hidden phases cannot take focus.
  useEffect(() => {
    const id = pendingFocusId.current;
    if (!focusRequest || !id) return;
    pendingFocusId.current = null;
    document.getElementById(id)?.focus();
  }, [focusRequest]);
  useEffect(() => {
    if (!busy && serverErrorsToFocus.current) {
      focusFirst(serverErrorsToFocus.current);
      serverErrorsToFocus.current = null;
    }
  }, [busy]);
  const identityInput = useRef(null), identityBackInput = useRef(null), portraitInput = useRef(null), supportingInput = useRef(null);
  function changeIdentityKind(kind) {
    setIdentityKind(kind);
    handleSingleFile('identityFile', identityInput, setIdentityFile, identityFile, null);
    handleSingleFile('identityBackFile', identityBackInput, setIdentityBackFile, identityBackFile, null);
  }

  function handleSingleFile(field, inputRef, setFile, previousFile, nextFile) {
    setImageIssues(previous => {
      const next = new Map(previous);
      if (previousFile) next.delete(previousFile);
      return next;
    });
    setUploadedDocuments(null);
    idempotencyKey.current = null;
    setNotice(null);
    if (!nextFile) {
      setFile(null);
      setErrors(previous => ({ ...previous, [field]: undefined, files: undefined }));
      return;
    }
    if (!isValidImageFile(nextFile)) {
      if (inputRef.current) inputRef.current.value = '';
      setFile(null);
      setErrors(previous => ({ ...previous, [field]: MSG49, files: undefined }));
      return;
    }
    setFile(nextFile);
    setErrors(previous => ({ ...previous, [field]: undefined, files: undefined }));
  }

  function handleSupportingFiles(selectedFiles, { replaceSelection = true } = {}) {
    if (replaceSelection) setSupportingFileRejection(null);
    setErrors(previous => ({ ...previous, supportingFiles: undefined, files: undefined }));
    setImageIssues(previous => new Map([...previous].filter(([file]) => file === identityFile || file === identityBackFile || file === portraitFile)));
    setUploadedDocuments(null);
    idempotencyKey.current = null;
    setNotice(null);
    if (!selectedFiles.length) {
      setSupportingFiles([]);
      return;
    }
    if (selectedFiles.length > MAX_SUPPORTING_FILES) {
      if (supportingInput.current) supportingInput.current.value = '';
      setSupportingFiles([]);
      setSupportingFileRejection(`Tối đa ${MAX_SUPPORTING_FILES} giấy tờ bổ sung.`);
      return;
    }
    const invalid = selectedFiles.some(file => !isValidImageFile(file));
    if (invalid) {
      if (supportingInput.current) supportingInput.current.value = '';
      setSupportingFiles([]);
      setSupportingFileRejection(MSG49);
      return;
    }
    setSupportingFiles(selectedFiles);
  }

  function handlePreviewValidation(field, inputRef, setFile, file, message) {
    if (!message) {
      setImageIssues(previous => {
        const next = new Map(previous);
        next.delete(file);
        return next;
      });
      return;
    }
    if (inputRef.current) inputRef.current.value = '';
    if (field === 'supportingFiles') {
      setSupportingFiles(previous => previous.filter(item => item !== file));
      setSupportingFileRejection(MSG49);
    } else {
      setFile(null);
    }
    setUploadedDocuments(null);
    idempotencyKey.current = null;
    setImageIssues(previous => {
      const next = new Map(previous);
      next.delete(file);
      return next;
    });
    if (field !== 'supportingFiles') setErrors(previous => ({ ...previous, [field]: MSG49, files: undefined }));
  }

  function update(field, value) {
    idempotencyKey.current = null;
    setUploadedDocuments(null);
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({
      ...previous,
      [field]: undefined,
      files: undefined
    }));
    setNotice(null);
  }

  function requestFocus(id) {
    pendingFocusId.current = id;
    setFocusRequest(value => value + 1);
  }

  function focusFirst(nextErrors) {
    const first = FIELD_TARGETS.find(([field]) => nextErrors[field]);
    if (!first) return;
    setPhase(first[2]);
    requestFocus(first[1]);
  }

  function goToPhase(next) {
    setPhase(next);
    setNotice(null);
    requestFocus(next === 2 ? 'sitter-doc-' + identityKind : PHASE_FIRST_TARGET[next]);
  }

  function continueToNextPhase() {
    const phaseFields = FIELD_TARGETS.filter(([, , owner]) => owner === phase).map(([field]) => field);
    const allErrors = validate({ ...form, passport, identityFile, identityBackFile, portraitFile, supportingFiles });
    const phaseErrors = Object.fromEntries(phaseFields.filter(field => allErrors[field]).map(field => [field, allErrors[field]]));
    setErrors(previous => ({ ...previous, ...Object.fromEntries(phaseFields.map(field => [field, phaseErrors[field]])) }));
    if (Object.keys(phaseErrors).length) {
      setNotice(null);
      focusFirst(phaseErrors);
      return;
    }
    goToPhase(phase + 1);
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || reapplyBlocked) return;
    if (phase < SITTER_STEPS.length - 1) {
      continueToNextPhase();
      return;
    }
    const nextErrors = validate({
      ...form,
      services: form.services,
      areas: form.areas,
      passport,
      identityFile,
      identityBackFile,
      portraitFile,
      supportingFiles
    });
    if (imageIssues.size) nextErrors.files = [...imageIssues.values()].join(' ');
    if (!policies.current().ready || agreementKey !== policies.current().key) nextErrors.agreement = MSG01;
    setErrors(nextErrors);
    if (supportingFileRejection || Object.values(nextErrors).some(Boolean)) {
      setNotice(null);
      focusFirst({ ...nextErrors, supportingFiles: supportingFileRejection || nextErrors.supportingFiles });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      let documents = uploadedDocuments;
      if (!documents) {
        const files = [
          { file: identityFile, documentType: passport ? 'PASSPORT' : 'IDENTITY_FRONT' },
          ...(passport ? [] : [{ file: identityBackFile, documentType: 'IDENTITY_BACK' }]),
          { file: portraitFile, documentType: 'PORTRAIT' },
          ...supportingFiles.map((file) => ({
            file,
            documentType: 'CERTIFICATE'
          }))
        ];
        documents = [];
        for (const item of files) {
          let uploaded;
          try { uploaded = await api.uploadDocument(item.file, { documentType: item.documentType }); }
          catch (failure) {
            const message = ['IMAGE_DIMENSIONS_EXCEEDED', 'VALIDATION_FAILED', 'INVALID_DOCUMENT'].includes(failure.code)
              ? MSG49 : errorMessage(failure);
            failure.fieldErrors = { [({ PASSPORT: 'identityFile', IDENTITY_FRONT: 'identityFile', IDENTITY_BACK: 'identityBackFile', PORTRAIT: 'portraitFile' })[item.documentType] ?? 'supportingFiles']: message };
            throw failure;
          }
          if (
            !uploaded ||
            typeof uploaded.documentId !== 'string' ||
            typeof uploaded.storageRef !== 'string'
          ) {
            throw new ApiError('INVALID_RESPONSE');
          }
          documents.push({ ...uploaded, documentType: item.documentType });
        }
        setUploadedDocuments(documents);
      }
      if (!idempotencyKey.current)
        idempotencyKey.current = api.createIdempotencyKey?.();
      const nameCheck = validateStructuredName(
        { familyAndMiddleName: form.familyAndMiddleName, givenName: form.givenName },
        { maxTotal: 100, lettersOnly: false }
      );
      const result = await api.submit(
        {
          familyAndMiddleName: nameCheck.familyAndMiddleName,
          givenName: nameCheck.givenName,
          displayName: nameCheck.fullName,
          email: form.contactValue.trim(),
          phone: form.phone.trim(),
          dateOfBirth: form.dateOfBirth,
          gender: form.gender,
          residence: form.residence.trim(),
          identityNumber: form.identityNumber.trim(),
          identityIssuedOn: form.identityIssuedOn,
          identityIssuedBy: form.identityIssuedBy.trim(),
          experience: form.experience.trim(),
          requestedServices: lines(form.services),
          workAreas: lines(form.areas),
          employmentType: form.employmentType,
          documents,
          policyVersions: policies.current().versions
        },
        { key: idempotencyKey.current }
      );
      setReceipt(result);
      setForm({
        familyAndMiddleName: '',
        givenName: '',
        contactChannel: 'EMAIL',
        contactValue: '',
        phone: '',
        dateOfBirth: '',
        gender: '',
        residence: '',
        identityNumber: '',
        identityIssuedOn: '',
        identityIssuedBy: '',
        experience: '',
        services: '',
        areas: '',
        employmentType: ''
      });
      setIdentityFile(null);
      setIdentityBackFile(null);
      setPortraitFile(null);
      setSupportingFiles([]);
      setUploadedDocuments(null);
      idempotencyKey.current = null;
    } catch (error) {
      const aliases = { requestedServices: 'services', workAreas: 'areas', documents: 'identityFile', email: 'contactValue', displayName: 'givenName' };
      const next = {};
      for (const [key, value] of Object.entries(error.fieldErrors ?? {})) {
        const field = aliases[key] ?? key;
        if (['familyAndMiddleName', 'givenName', 'dateOfBirth', 'gender', 'residence', 'contactValue', 'phone', 'identityNumber', 'identityIssuedOn', 'identityIssuedBy', 'experience', 'services', 'areas', 'identityFile', 'identityBackFile', 'portraitFile', 'supportingFiles', 'employmentType'].includes(field)
          && typeof value === 'string' && value.length <= 300) next[field] = value;
      }
      if (error.code === 'CONTACT_UNAVAILABLE') {
        if (error.conflictField === 'phone' && !next.phone) next.phone = MSG40_PHONE;
        if (error.conflictField === 'email' && !next.contactValue) next.contactValue = MSG40_EMAIL;
      }
      if (error.code === 'AGE_REQUIREMENT_NOT_MET') next.dateOfBirth = MSG39;
      if (error.code === 'INVALID_DOCUMENT' && !next.identityFile && !next.supportingFiles) next.identityFile = MSG49;
      setErrors(previous => ({ ...previous, ...next }));
      serverErrorsToFocus.current = next;
      if (error.code === 'CONTACT_UNAVAILABLE' && (next.contactValue || next.phone)) return;
      const message = Object.values(next).length ? Object.values(next).join(' ') : errorMessage(error, passport);
      if (!Object.values(next).length) formRef.current?.scrollIntoView?.({ block: 'start' });
      setNotice({
        state: error?.status === 403 ? 'forbidden' : 'error',
        title: 'Chưa gửi được hồ sơ',
        message
      });
    } finally {
      setBusy(false);
    }
  }

  if (receipt) {
    const labels = { PENDING: 'Đã tiếp nhận hồ sơ', UNDER_REVIEW: 'Hồ sơ đang được xét duyệt', INTERVIEW: 'Đang ở bước phỏng vấn', APPROVED: 'Hồ sơ đã được duyệt', REJECTED: 'Hồ sơ chưa được duyệt' };
    return <section className="sitter-application" aria-labelledby="sitter-application-receipt-title">
      <div className="sitter-application__card sitter-application__receipt">
        <span className="sitter-application__success-icon" aria-hidden="true">{receipt.state === 'REJECTED' ? '!' : '✓'}</span>
        <p className="sitter-application__eyebrow">PawWorld · Hồ sơ của bạn</p>
        <h2 id="sitter-application-receipt-title">{labels[receipt.state] || 'Đã tiếp nhận hồ sơ'}</h2>
        <p>{receipt.state === 'PENDING'
          ? `Cảm ơn bạn! Đơn ứng tuyển ${receipt.applicationCode} của bạn đã được tiếp nhận. Paw World sẽ gọi cho bạn để hẹn phỏng vấn.`
          : 'Hồ sơ đang chờ PawWorld xét duyệt. Tài khoản người chăm sóc chỉ được tạo khi Admin duyệt hồ sơ.'}</p>
        {receipt.state === 'REJECTED' && <>
          <h3>Lý do từ chối</h3>
          <p>{receipt.rejectionReason || 'Chưa có nội dung lý do được cung cấp.'}</p>
          {receipt.reapplyAt && <p>Có thể nộp lại từ {new Date(receipt.reapplyAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} (giờ Việt Nam).</p>}
          <p>Khi đến hạn, kiểm tra lại trạng thái để mở hồ sơ mới.</p>
        </>}
        <div className="sitter-application__tracking">
          <span>Mã hồ sơ của bạn</span><strong>{receipt.applicationCode}</strong>
          {receipt.state === 'PENDING' && <span>Trạng thái: Chờ duyệt</span>}
          <small>Lưu mã này để tra cứu hồ sơ và xác minh bằng mã OTP gửi tới email đã nộp.</small>
        </div>
        <Link className="registration-submit" to="/sitter/application-status">Theo dõi hồ sơ →</Link>
        <Link to="/">Về trang chủ</Link>
      </div>
    </section>;
  }

  const apiUnavailable = !api?.uploadDocument || uploadsAvailable === false;
  function field(name, label, options = {}) {
    return <label className="sitter-application__field" htmlFor={`sitter-applicant-${name}`}>
      <span>{label} <b aria-hidden="true">*</b></span>
      <input id={`sitter-applicant-${name}`} autoComplete="off" required {...options} value={form[name]}
        aria-invalid={!!errors[name]} aria-describedby={errors[name] ? `sitter-error-${name}` : undefined}
        onChange={event => update(name, event.target.value)} />
      {errors[name] && <small className="sitter-application__error" id={`sitter-error-${name}`}>{errors[name]}</small>}
    </label>;
  }
  return <section className="sitter-application" aria-labelledby="sitter-application-title">
    <div className="sitter-application__card">
      <RegistrationStepper steps={SITTER_STEPS} current={phase} label="Các bước điền hồ sơ" disabled={busy}
        canSelect={index => index < phase} onSelect={goToPhase} />
      <header className="sitter-application__header">
        <p className="sitter-application__eyebrow">PawWorld · Pet Sitter</p>
        <h2 id="sitter-application-title">Kể chúng mình nghe về bạn</h2>
        <p>Hoàn thiện hồ sơ để bắt đầu hành trình chăm sóc những người bạn nhỏ.</p>
        <p>Nhập cả email và số điện thoại. Bạn chưa cần có tài khoản để ứng tuyển.</p>
      </header>
      {!reapplyBlocked && apiUnavailable && <Notice state="pending" title="Chưa mở tiếp nhận giấy tờ">Kho giấy tờ riêng tư hiện chưa sẵn sàng. Bạn có thể chuẩn bị thông tin; hồ sơ chỉ được gửi khi hệ thống tiếp nhận hoạt động.</Notice>}
      <form ref={formRef} className="sitter-application__form" noValidate onSubmit={submit}>
        {reapplyBlocked && <Notice state="warning" title="Chưa đến hạn nộp lại"
          action={<Button type="button" variant="secondary" onClick={onRefreshApplication}>Cập nhật trạng thái hồ sơ</Button>}>
          {reapplyMessage(reapplyDate)}
        </Notice>}
        {notice && <Notice state={notice.state} title={notice.title}>{notice.message}</Notice>}
        <fieldset className="sitter-application__body" disabled={busy || reapplyBlocked}>
          <legend className="pwc-visually-hidden">Thông tin ứng tuyển</legend>
          <div className="sitter-application__phase" hidden={phase !== 0}>
          <div className="sitter-application__section-heading"><span>01</span><h3>Thông tin cá nhân</h3><small>Cần đủ 18 tuổi để ứng tuyển</small></div>
          <div className="sitter-application__grid">
            {field('familyAndMiddleName', 'Họ và tên đệm', { autoComplete: 'family-name', maxLength: 100, placeholder: 'Nguyễn Văn' })}
            {field('givenName', 'Tên', { autoComplete: 'given-name', maxLength: 100, placeholder: 'An' })}
            {field('contactValue', 'Email', { type: 'email', autoComplete: 'email' })}
            {field('phone', 'Số điện thoại', { type: 'tel', autoComplete: 'tel', placeholder: '0912345678' })}
            {field('dateOfBirth', 'Ngày sinh', { type: 'date', autoComplete: 'bday' })}
            <label className="sitter-application__field" htmlFor="sitter-applicant-gender"><span>Giới tính theo giấy tờ <b aria-hidden="true">*</b></span>
              <select id="sitter-applicant-gender" required value={form.gender} aria-invalid={!!errors.gender}
                aria-describedby={errors.gender ? 'sitter-error-gender' : undefined} onChange={event => update('gender', event.target.value)}>
                <option value="">Chọn giới tính theo giấy tờ</option>
                {['Nam', 'Nữ', 'Khác'].map(value => <option key={value} value={value}>{value}</option>)}
              </select>
              {errors.gender && <small className="sitter-application__error" id="sitter-error-gender">{errors.gender}</small>}
            </label>
            {field('residence', 'Nơi cư trú theo giấy tờ', { maxLength: 500, placeholder: 'Nhập nơi cư trú trên giấy tờ' })}
            {field('identityNumber', 'Số CCCD hoặc hộ chiếu', { maxLength: 24, placeholder: 'Nhập số trên giấy tờ của bạn' })}
            {field('identityIssuedOn', 'Ngày cấp giấy tờ', { type: 'date' })}
            {field('identityIssuedBy', 'Nơi cấp giấy tờ', { maxLength: 500, placeholder: 'Nhập cơ quan cấp trên giấy tờ' })}
          </div>
          </div>
          <div className="sitter-application__phase" hidden={phase !== 1}>
          <div className="sitter-application__section-heading"><span>02</span><h3>Công việc mong muốn</h3></div>
          <fieldset className="sitter-application__services" id="sitter-applicant-employmentType" tabIndex={-1} aria-describedby={errors.employmentType ? 'sitter-error-employmentType' : undefined}>
            <legend>Hình thức làm việc <b aria-hidden="true">*</b></legend>
            <div className="sitter-application__service-choices">{[['FULL_TIME', 'Toàn thời gian (Full-time)'], ['PART_TIME', 'Bán thời gian (Part-time)']].map(([value, label]) =>
              <label key={value} className={form.employmentType === value ? 'is-selected' : ''}><input type="radio" name="employmentType" value={value} required checked={form.employmentType === value} onChange={() => update('employmentType', value)} /><span>{label}</span></label>)}</div>
            {errors.employmentType && <p className="sitter-application__error" id="sitter-error-employmentType">{errors.employmentType}</p>}
          </fieldset>
          <fieldset className="sitter-application__services" id="sitter-applicant-services" tabIndex={-1}>
            <legend>Nhóm dịch vụ có thể làm việc <b aria-hidden="true">*</b></legend>
            {catalog.data?.available && catalog.data.services.length ? <div className="sitter-application__service-choices">
              {catalog.data.services.map(service => <label key={service.id} className={lines(form.services).includes(service.name) ? 'is-selected' : ''}>
                <input type="checkbox" checked={lines(form.services).includes(service.name)} onChange={event => update('services',
                  (event.target.checked ? [...lines(form.services), service.name] : lines(form.services).filter(name => name !== service.name)).join('\n'))} />
                <span>{service.name}</span>
              </label>)}
            </div> : <label className="sitter-application__field"><span>Dịch vụ mong muốn (mỗi dòng một mục)</span>
              <textarea rows={2} maxLength={800} value={form.services} onChange={event => update('services', event.target.value)} placeholder="Nhập dịch vụ chăm sóc thú cưng bạn có thể thực hiện" />
            </label>}
            {errors.services && <p className="sitter-application__error">{errors.services}</p>}
          </fieldset>
          <div className="sitter-application__grid">
            <label className="sitter-application__field"><span>Thành phố</span><input value="Hà Nội" readOnly /><small>Khu vực phục vụ hiện tại của PawWorld</small></label>
            <label className="sitter-application__field"><span>Khu vực mong muốn <b aria-hidden="true">*</b></span>
              <textarea id="sitter-applicant-areas" rows={2} maxLength={800} required value={form.areas} placeholder="Nhập phường/xã bạn muốn làm việc, mỗi dòng một khu vực"
                aria-invalid={!!errors.areas} onChange={event => update('areas', event.target.value)} />
              {errors.areas && <small className="sitter-application__error">{errors.areas}</small>}
            </label>
          </div>
          <label className="sitter-application__field"><span>Kinh nghiệm chăm sóc thú cưng <b aria-hidden="true">*</b></span>
            <textarea id="sitter-applicant-experience" rows={4} minLength={10} maxLength={2000} required value={form.experience}
              placeholder="Bạn đã từng chăm sóc chó, mèo như thế nào? Chia sẻ kinh nghiệm và những điều bạn tự tin nhất."
              aria-invalid={!!errors.experience} onChange={event => update('experience', event.target.value)} />
            <small className="sitter-application__counter">Tối thiểu 10 ký tự · {form.experience.length}/2000</small>
            {errors.experience && <small className="sitter-application__error">{errors.experience}</small>}
          </label>
          </div>
          <div className="sitter-application__phase" hidden={phase !== 2}>
          <div className="sitter-application__section-heading"><span>03</span><h3>Giấy tờ ứng tuyển</h3></div>
          <p className="sitter-application__file-hint">Ảnh JPG hoặc PNG, tối đa 5 MB và 4 megapixel/tệp (ví dụ 2000 × 2000 pixel). Giấy tờ được lưu riêng tư để xét duyệt hồ sơ.</p>
          <ApplicationIdentityChoice value={identityKind} onChange={changeIdentityKind} />
          <div key={identityKind} className="sitter-application__upload"><label htmlFor="sitter-applicant-id-file">{passport ? 'Ảnh trang thông tin hộ chiếu' : 'Ảnh mặt trước CCCD'} <b aria-hidden="true">*</b></label>
            <small>{passport ? 'Chụp trọn trang có ảnh và số hộ chiếu.' : 'Chụp rõ toàn bộ mặt trước căn cước.'}</small>
            <input ref={identityInput} id="sitter-applicant-id-file" type="file" accept="image/jpeg,image/png" required aria-invalid={!!(errors.identityFile || errors.files)}
              onChange={event => handleSingleFile('identityFile', identityInput, setIdentityFile, identityFile, event.target.files?.[0] ?? null)} />
            {identityFile && <ApplicationImagePreview documentLabel={passport ? APPLICATION_DOCUMENT_LABELS.PASSPORT : APPLICATION_DOCUMENT_LABELS.IDENTITY_FRONT} key={identityFile.name + identityFile.lastModified} file={identityFile} disabled={busy} onValidation={message => handlePreviewValidation('identityFile', identityInput, setIdentityFile, identityFile, message)} onRemove={() => { if (identityInput.current) identityInput.current.value = ''; handleSingleFile('identityFile', identityInput, setIdentityFile, identityFile, null); }} />}
            {errors.identityFile && <small className="sitter-application__error" role="alert">{errors.identityFile}</small>}
          </div>
          {[
            ['IDENTITY_BACK', 'sitter-applicant-back-file', identityBackInput, identityBackFile, setIdentityBackFile, 'identityBackFile'],
            ['PORTRAIT', 'sitter-applicant-portrait-file', portraitInput, portraitFile, setPortraitFile, 'portraitFile']
          ].filter(([type]) => !passport || type !== 'IDENTITY_BACK').map(([type, id, inputRef, file, setFile, errorKey]) => <div className="sitter-application__upload" key={type}>
            <label htmlFor={id}>{APPLICATION_DOCUMENT_LABELS[type]} <b aria-hidden="true">*</b></label>
            <small>{type === 'PORTRAIT' ? 'Ảnh rõ mặt, chụp một người; chỉ dùng xét duyệt hồ sơ.' : 'Chụp rõ toàn bộ mặt sau căn cước.'}</small>
            <input ref={inputRef} id={id} type="file" required accept="image/jpeg,image/png" aria-invalid={!!errors[errorKey]} onChange={event => {
              handleSingleFile(errorKey, inputRef, setFile, file, event.target.files?.[0] ?? null);
            }} />
            {file && <ApplicationImagePreview documentLabel={APPLICATION_DOCUMENT_LABELS[type]} key={file.name + file.lastModified} file={file} disabled={busy} onValidation={message => handlePreviewValidation(errorKey, inputRef, setFile, file, message)} onRemove={() => {
              if (inputRef.current) inputRef.current.value = '';
              handleSingleFile(errorKey, inputRef, setFile, file, null);
            }} />}
            {errors[errorKey] && <small className="sitter-application__error" role="alert">{errors[errorKey]}</small>}
          </div>)}
          <div className="sitter-application__upload"><label htmlFor="sitter-applicant-supporting-files">Ảnh chứng chỉ hoặc tài liệu bổ sung <small>(không bắt buộc)</small></label>
            <small>Tối đa 5 ảnh bổ sung về kinh nghiệm hoặc chứng chỉ của bạn</small>
            <input ref={supportingInput} id="sitter-applicant-supporting-files" type="file" accept="image/jpeg,image/png" multiple aria-invalid={!!(supportingFileRejection || errors.supportingFiles)}
              onChange={event => handleSupportingFiles(Array.from(event.target.files ?? []))} />
            {supportingFiles.length > 0 && <small>Đã chọn {supportingFiles.length} ảnh</small>}
            {supportingFiles.map((file, index) => <ApplicationImagePreview documentLabel={`Giấy tờ bổ sung ${index + 1}`} key={index + file.name + file.lastModified} file={file} disabled={busy} onValidation={message => handlePreviewValidation('supportingFiles', supportingInput, setSupportingFiles, file, message)} onRemove={() => {
              if (supportingInput.current) supportingInput.current.value = '';
              handleSupportingFiles(supportingFiles.filter((_, i) => i !== index), { replaceSelection: false });
            }} />)}
            {(supportingFileRejection || errors.supportingFiles) && <small className="sitter-application__error" role="alert">
              {supportingFileRejection || errors.supportingFiles}
            </small>}
            {supportingFileRejection && <Button type="button" variant="secondary" onClick={() => handleSupportingFiles(supportingFiles)}>
              Bỏ ảnh bổ sung lỗi
            </Button>}
          </div>
          {imageIssues.size > 0 && <p className="sitter-application__error" role="alert">{[...imageIssues.values()].join(' ')}</p>}
          {errors.files && <p className="sitter-application__error" role="alert">{errors.files}</p>}
          <div className="registration-consent">
            <input id="sitter-agreement" type="checkbox" checked={agreementKey === policies.key && policies.ready} disabled={!policies.ready}
              onChange={event => { setAgreementKey(event.target.checked ? policies.current().key : ''); setErrors(previous => ({ ...previous, agreement: undefined })); }} />
            <label htmlFor="sitter-agreement">Tôi đồng ý với Điều khoản dịch vụ và Chính sách quyền riêng tư của PawWorld.</label>
            <PolicyContextLinks context="sitterApplication" />
            {!policies.ready && <p role="status">{policies.status === 'loading' ? 'Đang tải các chính sách áp dụng…' : policies.status === 'error' ? <>Chưa tải được chính sách. <button type="button" onClick={policies.retry}>Thử lại</button></> : 'Chính sách đăng ký hiện chưa sẵn sàng. Vui lòng thử lại sau.'}</p>}
            {errors.agreement && <p className="sitter-application__error" role="alert">{errors.agreement}</p>}
          </div>
          </div>
        </fieldset>
        <div className={`sitter-application__actions${phase === 0 ? ' sitter-application__actions--single' : ''}`}>
          {phase > 0 && <Button className="sitter-application__back" type="button" variant="secondary" disabled={busy}
            onClick={() => goToPhase(phase - 1)}>← Quay lại</Button>}
          {phase < SITTER_STEPS.length - 1
            ? <Button className="sitter-application__submit" type="submit" disabled={reapplyBlocked || busy}>Tiếp tục →</Button>
            : <Button className="sitter-application__submit" type="submit" loading={busy} loadingLabel="Đang gửi hồ sơ…" disabled={reapplyBlocked || apiUnavailable || !policies.ready}>Gửi hồ sơ ứng tuyển →</Button>}
        </div>
        {phase === SITTER_STEPS.length - 1 && <p className="sitter-application__review-hint">PawWorld sẽ kiểm tra hồ sơ và liên hệ với bạn về bước tiếp theo.</p>}
      </form>
    </div>
  </section>;
}
