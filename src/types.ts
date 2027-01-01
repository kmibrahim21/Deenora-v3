
/**
 * Global Type Definitions for Madrasah SaaS Management System
 */

export type PayrollWorkingDaysBasis =
  | 'calendar_days'
  | 'working_days_excluding_friday'
  | 'fixed_30';

export interface PayrollSettings {
  working_days_basis: PayrollWorkingDaysBasis;
  deduct_for_absent: boolean;
  late_grace_count: number;
  late_cutoff_time?: string;
}

export interface TeacherPayrollAdjustment {
  advance_deduction?: number;
  bonus_amount?: number;
  other_deduction?: number;
  attendance_deduction_override?: number | null;
  notes?: string;
  updated_at?: string;
}

export type Language = 'bn' | 'en';

export type UserRole = 'super_admin' | 'madrasah_admin' | 'manager' | 'accountant' | 'teacher' | 'parent' | 'marketer';

export interface PaymentGatewayConfig {
  active_mode: 'semi_auto' | 'eps_api';
  eps_enabled: boolean;
  semi_auto_enabled: boolean;
  eps_environment: 'live' | 'sandbox';
  eps_configured?: boolean;
  show_footer_banner?: boolean;
}

export interface SubscriptionExpiryReminderConfig {
  enabled: boolean;
  include_day_zero?: boolean;
  template_text: string;
  last_cron_run_at?: string | null;
  last_cron_summary?: {
    run_at: string;
    trigger: 'cron' | 'manual';
    checked: number;
    matched: number;
    sent: number;
    skipped: number;
    failed: number;
    message: string;
  } | null;
}

export interface SubscriptionReminderConfig {
  sms: {
    enabled: boolean;
    remind_3d_before: boolean; // Dhaka day 12 (3 days before 15th)
    remind_1d_before: boolean; // Dhaka day 14 (1 day before 15th)
    template_bn: string;
  };
  voice: {
    enabled: boolean;
    remind_3d_before: boolean; // Dhaka day 12
    remind_1d_before: boolean; // Dhaka day 14
    voice_template_id: string | null;
    voice_template_title?: string | null;
  };
  in_app: {
    enabled: boolean;
    show_3_days_before: boolean; // Dhaka days 12–13
    show_1_day_before: boolean; // Dhaka days 14–15
    title_bn: string;
    message_bn: string;
  };
  auto_deactivate_on_16th: boolean;
  last_cron_run_at?: string | null;
  last_cron_summary?: {
    run_at: string;
    trigger: 'cron' | 'manual';
    month: string;
    dhaka_day: number;
    checked: number;
    unpaid_count: number;
    sms_sent: number;
    sms_failed: number;
    voice_sent: number;
    voice_failed: number;
    deactivated: number;
    skipped: number;
    message: string;
  } | null;
}

export interface SmsProviderConfig {
  reve: {
    masking_enabled: boolean;
    non_masking_enabled: boolean;
  };
  automas: {
    masking_enabled: boolean;
    non_masking_enabled: boolean;
  };
  primary: {
    masking: 'reve' | 'automas';
    non_masking: 'reve' | 'automas';
  };
  default_type?: 'masking' | 'non_masking';
  masking_rate?: number;
  non_masking_rate?: number;
  payment_gateway?: PaymentGatewayConfig;
  eps_vault?: string;
  subscription_expiry_reminders?: SubscriptionExpiryReminderConfig;
  subscription_reminder_config?: SubscriptionReminderConfig;
}

export interface FeeReminderRunSummary {
  month: string;
  run_at: string;
  trigger: 'cron' | 'manual';
  status: 'success' | 'partial' | 'insufficient_balance' | 'no_due_students' | 'failed';
  eligible_students: number;
  sms_sent: number;
  sms_failed: number;
  sms_parts_used: number;
  voice_sent: number;
  voice_cost: number;
  message: string;
}

export interface FeeReminderSchedule {
  enabled: boolean;
  day_of_month: number;
  send_time_dhaka: string;
  channel: 'sms' | 'voice' | 'both';
  min_due_amount: number;
  sms_template_text: string;
  voice_template_id?: string | null;
  last_run_month?: string | null;
  last_run_at?: string | null;
  last_run_status?: FeeReminderRunSummary['status'] | null;
  last_run_summary?: FeeReminderRunSummary | null;
}

export interface Institution {
  id: string;
  name: string;
  address?: string;
  phone?: string;
  institute_code?: string;
  logo_url?: string;
  signature_url?: string;
  seal_url?: string;
  institution_type: 'madrasah' | 'school' | 'kindergarten' | 'choching' | 'system';
  config_json: {
    modules: {
      attendance: boolean;
      exam?: boolean;
      results?: boolean;
      admit_card?: boolean;
      seat_plan?: boolean;
      accounting: boolean;
      library?: boolean;
      academic_year_promotion?: boolean;
      voice_broadcast?: boolean;
      sms?: boolean;
      messages?: boolean;
      certificates?: boolean;
      student_photo?: boolean;
      id_cards?: boolean;
      exam_routine?: boolean;
      parent_portal?: boolean;
      donations?: boolean;
      class_routine?: boolean;
      live_chat?: boolean;
      internet_voice_call?: boolean;
      backup_restore?: boolean;
      biometric_device_sync?: boolean;
      qr_attendance?: boolean;
      question_bank?: boolean;
      hifz_tracker?: boolean;
      hostel_management?: boolean;
      public_website?: boolean;
      ai_voice_autopilot?: boolean;
    };
    result_engine: 'school' | 'befaq' | 'qawmi_custom';
    class_result_engines?: Record<string, 'gpa' | 'befaq' | 'high_school' | 'school'>;
    merit_ranking_mode?: 'gpa_first' | 'total_marks_first' | 'off';
    optional_subject_total_mode?: 'exclude' | 'bonus_above_40' | 'include';
    result_system: 'grading' | 'marks' | 'hifz' | 'grading_optional' | 'high_school';
    attendance_type: 'daily' | 'period';
    fee_structure: 'monthly' | 'session';
    ui_mode: 'madrasah' | 'school';
    template_set?: string;
    fee_engine?: 'school' | 'qawmi' | 'kindergarten' | 'simple';
    accounting_mode?: 'qawmi_flexible' | 'school_system';
    student_limit?: number;
    branch_limit?: number;
    shared_branch_student_limit?: boolean;
    user_pin?: string;
    academic_year_start?: string;
    active_academic_year_id?: string;
    attendance_settings?: {
      start_time?: string;
      end_time?: string;
      half_day_time?: string;
      full_day_time?: string;
      late_grace_minutes?: number;
      teacher_start_time?: string;
      teacher_end_time?: string;
      teacher_late_grace_minutes?: number;
      sessions?: { id: string; name: string }[];
      class_sessions?: Record<string, { id: string; name: string }[]>;
      class_times?: Record<string, { start_time?: string; end_time?: string; half_day_time?: string; full_day_time?: string; late_grace_minutes?: number }>;
    };
    subscription?: {
      package_name?: string;
      package_rate?: number;
      subscription_type?: string;
      paid_months?: string[];
    };
    institute_code?: string;
    marketer_id?: string;
    marketer_name?: string;
    marketer_commission_rate?: number;
    marketer_base_deduction?: number;
    weekly_holidays?: number[];
    fee_reminder_schedule?: FeeReminderSchedule;
    seal_url?: string;
    signature_url?: string;
    signature_height?: number;
    arabic_calligraphy_url?: string;
    arabic_calligraphy_width?: number;
    name_english?: string;
    address_arabic?: string;
    exam_manual_attendance?: Record<string, Record<string, string>>;
    package_name?: string;
    features?: {
      student_attendance_sms?: boolean;
      fee_collection_sms?: boolean;
      teacher_attendance_deduction?: boolean;
      teacher_salary_sms?: boolean;
    };
    auto_reg_config?: {
      enabled: boolean;
      prefix: string;
      startNumber: number;
      paddingLength: number;
      formatMode?: 'class_serial' | 'sequential';
    };
    admission_sms_enabled?: boolean;
    payroll_settings?: PayrollSettings;
    payroll_adjustments?: Record<string, Record<string, TeacherPayrollAdjustment>>;
    teacher_attendance?: Record<string, Record<string, any>>;
    hifz_settings?: {
      class_departments?: Record<string, 'hifz' | 'nazera' | 'qaida' | 'off'>;
    };
    public_site?: {
      slug?: string;
      theme_preset?: 'madrasah_classic' | 'madrasah_noor' | 'academic_modern' | 'academic_vibrant';
      tagline?: string;
      about?: string;
      ticker_text?: string;
      banner_text?: string;
      admission_open?: boolean;
      admission_note?: string;
      established_year?: string;
      office_hours?: string;
      principal_name?: string;
      principal_title?: string;
      principal_message?: string;
      principal_photo_url?: string;
      hero_image_url?: string;
      gallery_urls?: string[];
      facebook_url?: string;
      youtube_url?: string;
      website_url?: string;
      map_url?: string;
      notices?: Array<{
        id: string;
        title: string;
        message: string;
        created_at: string;
      }>;
    };
  };
  theme: string;
  status: 'active' | 'suspended' | 'trial';
  is_active: boolean;
  is_super_admin: boolean;
  created_at: string;
  email?: string; // Login email (read-only in settings)
  contact_email?: string; // Contact email used for PDFs
  balance: number;
  sms_balance: number;
  subscription_end?: string;
  voice_sender_id?: string;
  sms_rate?: number;
  voice_rate?: number;
  reve_api_key?: string;
  reve_secret_key?: string;
  reve_client_id?: string;
  reve_non_masking_id?: string;
  automas_api_key?: string;
  automas_masking_sender_id?: string;
  automas_non_masking_sender_id?: string;
  custom_subscription_fee?: number;
}

export interface Voice {
  id: string;
  institution_id: string;
  title: string;
  file_url: string;
  provider_voice_id: string | null;
  provider_voice_name: string | null;
  admin_status: 'pending' | 'approved' | 'rejected' | 'draft';
  provider_status: 'pending' | 'approved' | 'rejected' | 'draft';
  created_at: string;
}

export interface BefaqExam {
  id: string;
  institution_id: string;
  exam_name: string;
  exam_year: string;
  marhala_id: string; // class_id
  is_active: boolean;
  academic_year_id?: string;
  is_published?: boolean;
  created_at: string;
  classes?: Class;
}

export interface BefaqSubject {
  id: string;
  exam_id: string;
  subject_name: string;
  total_marks: number;
  passing_marks: number;
  sort_order?: number;
}

export interface BefaqResult {
  id: string;
  exam_id: string;
  student_id: string;
  subject_id: string;
  marks_obtained: number;
}

export interface QawmiResultConfig {
  id: string;
  institution_id: string;
  config_name: string;
  grade_settings: any; // JSON
  pass_mark_settings: any; // JSON
  is_active: boolean;
}

export interface Profile {
  id: string;
  institution_id: string;
  full_name: string;
  email?: string;
  role: UserRole;
  class_id?: string;
  class_name?: string;
  is_active: boolean;
  created_at: string;
  permissions?: {
    attendance?: boolean;
    fees?: boolean;
    results?: boolean;
    admit_card?: boolean;
    seat_plan?: boolean;
    accounting?: boolean;
    voice_broadcast?: boolean;
    sms?: boolean;
    dashboard?: boolean;
    institutions?: boolean;
    approvals?: boolean;
    tutorials?: boolean;
    read_only?: boolean;
    can_manage_students?: boolean;
    can_manage_classes?: boolean;
    can_send_sms?: boolean;
    can_send_free_sms?: boolean;
    can_manage_exams?: boolean;
    can_manage_accounting?: boolean;
    can_use_voice_call?: boolean;
    can_manage_attendance?: boolean;
    can_manage_institutions?: boolean;
    can_manage_approvals?: boolean;
    can_manage_results?: boolean;
    can_manage_teachers?: boolean;
    can_manage_sms?: boolean;
    can_manage_settings?: boolean;
    can_view_reports?: boolean;
    can_send_messages?: boolean;
    can_manage_hostel?: boolean;
    is_hostel_kitchen?: boolean;
    can_manage_hifz?: boolean;
    can_manage_library?: boolean;
    can_manage_id_cards?: boolean;
    can_manage_routine?: boolean;
    can_use_qr_attendance?: boolean;
    can_manage_homework?: boolean;
    can_manage_website?: boolean;
    can_view_accounting_only?: boolean;
    can_view_students_only?: boolean;
    can_view_results_only?: boolean;
    voice_dashboard?: boolean;
    donations?: boolean;
    allowed_classes?: string[];
    mobile?: string;
    commission_rate?: number;
    base_deduction?: number;
  };
}

export interface Class {
  id: string;
  institution_id: string;
  class_name: string;
  sort_order?: number | null;
  created_at?: string;
  batch_days?: string | null;
  batch_time?: string | null;
  course_duration_months?: number | null;
  default_course_fee?: number | null;
}

export interface Student {
  id: string;
  institution_id: string;
  class_id: string;
  sub_class_id?: string | null;
  biometric_id?: string;
  student_name: string;
  name_en?: string;
  admission_number?: string;
  roll: number | null;
  date_of_birth?: string;
  blood_group?: string;
  guardian_name?: string;
  mother_name?: string;
  guardian_phone: string;
  guardian_phone_2?: string;
  address?: string;
  notes?: string;
  photo_url?: string;
  student_type?: 'boarding' | 'day_scholar';
  department?: 'hifz' | 'nazera' | 'kitab' | 'other';
  sponsor_id?: string | null;
  academic_year_id?: string;
  registration_number?: string;
  section?: string;
  is_active?: boolean;
  created_at?: string;
  classes?: Class;
  gender?: string;
  nationality?: string;
  religion?: string;
  father_name?: string;
  father_occupation?: string;
  mother_occupation?: string;
  guardian_relation?: string;
  permanent_address?: string;
  previous_institution?: string;
  previous_class?: string;
  admission_date?: string | null;
  course_end_date?: string | null;
  billing_mode?: 'monthly' | 'course_package' | null;
  course_fee_total?: number | null;
  course_fee_paid?: number | null;
  next_due_date?: string | null;
  qr_secret?: string | null;
}

export interface Sponsor {
  id: string;
  institution_id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  created_at: string;
}

export interface StudentSponsorship {
  id: string;
  student_id: string;
  sponsor_id: string;
  amount: number;
  start_date: string;
  end_date?: string;
  status: 'active' | 'inactive';
}

export interface Exam {
  id: string;
  institution_id: string;
  class_id: string;
  exam_name: string;
  exam_date: string;
  is_published: boolean;
  academic_year_id?: string;
  created_at: string;
  classes?: Class;
}

export interface ExamSubject {
  id: string;
  exam_id: string;
  subject_name: string;
  full_marks: number;
  pass_marks: number;
  cq_full_marks?: number | null;
  mcq_full_marks?: number | null;
  practical_full_marks?: number | null;
  ct_full_marks?: number | null;
  cq_pass_marks?: number | null;
  mcq_pass_marks?: number | null;
  practical_pass_marks?: number | null;
  ct_pass_marks?: number | null;
  sort_order?: number;
  is_optional?: boolean;
  pair_with_id?: string | null;
}

export interface ExamMark {
  id: string;
  exam_id: string;
  student_id: string;
  subject_id: string;
  marks_obtained: number;
  cq_marks?: number | null;
  mcq_marks?: number | null;
  practical_marks?: number | null;
  ct_marks?: number | null;
  ct_failed?: boolean;
}

export interface Attendance {
  id: string;
  institution_id: string;
  student_id: string;
  class_id?: string;
  status: 'present' | 'absent' | 'late' | 'half_day' | 'holiday' | 'leave';
  date: string;
  session?: string;
  late_minutes?: number;
  arrival_time?: string;
  check_in?: string;
  note?: string;
  recorded_by: string;
  academic_year_id?: string;
  students?: Student;
}

export interface LedgerEntry {
  id: string;
  institution_id: string;
  type: 'income' | 'expense';
  category: string;
  amount: number;
  description: string;
  transaction_date: string;
  academic_year_id?: string;
  created_at: string;
}

export type FeeCategoryFrequency = 'monthly' | 'one_time' | 'annual' | 'exam' | 'custom';

export interface FeeCategory {
  id: string;
  name: string;
  frequency: FeeCategoryFrequency;
  is_default?: boolean;
  description?: string;
  color?: string;
  created_at?: string;
}

export interface FeeStructure {
  id: string;
  institution_id: string;
  class_id: string;
  fee_name: string;
  amount: number;
  due_date?: string;
  start_date?: string;
  category_id?: string;
  category_name?: string;
  created_at: string;
  classes?: {
    class_name: string;
  };
}

export interface Fee {
  id: string;
  institution_id: string;
  student_id: string;
  class_id: string;
  amount_paid: number;
  amount_due: number;
  discount?: number;
  month: string; // YYYY-MM
  status: 'paid' | 'unpaid' | 'partial';
  paid_at?: string;
  created_at?: string;
  academic_year_id?: string;
  students?: Student;
}

export interface ExamRoom {
  id: string;
  room_name: string;
  capacity: number;
}

export interface SeatAssignment {
  student_id: string;
  student_name: string;
  class_name: string;
  roll: number;
  room_name: string;
  seat_number: number;
}

export interface FinalResult {
  id: string;
  institution_id: string;
  class_id: string;
  title: string;
  academic_year_id?: string;
  created_at: string;
  classes?: Class;
  exams?: FinalResultExam[];
}

export interface FinalResultExam {
  id: string;
  final_result_id: string;
  exam_id: string;
  weight: number;
  exam?: Exam;
  sourceType?: 'exam' | 'final_result';
  finalResultId?: string;
  examName?: string;
}

export interface AcademicYear {
  id: string;
  institution_id: string;
  year_name: string;
  start_date: string;
  end_date: string;
  hijri_start_date?: string;
  hijri_end_date?: string;
  status: 'active' | 'archived';
  created_at: string;
}

export interface PromotionLog {
  id: string;
  institution_id: string;
  student_id: string;
  from_class_id: string;
  to_class_id: string;
  academic_year_from_id: string;
  academic_year_to_id: string;
  executed_at: string;
  status: 'promoted' | 'retained' | 'conditional';
}

export interface TeacherAttendanceSession {
  id: string;
  name: string;
  start_time?: string;
}

export interface TeacherPermissions {
  can_manage_attendance?: boolean;
  can_manage_results?: boolean;
  can_manage_students?: boolean;
  can_manage_exams?: boolean;
  can_manage_accounting?: boolean;
  can_manage_classes?: boolean;
  can_manage_settings?: boolean;
  can_send_sms?: boolean;
  can_send_free_sms?: boolean;
  can_use_voice_call?: boolean;
  can_view_reports?: boolean;
  can_manage_teachers?: boolean;
  can_upload_student_photos?: boolean;
  can_send_messages?: boolean;
  can_manage_hostel?: boolean;
  is_hostel_kitchen?: boolean;
  can_manage_hifz?: boolean;
  can_manage_library?: boolean;
  can_manage_id_cards?: boolean;
  can_manage_routine?: boolean;
  can_use_qr_attendance?: boolean;
  can_manage_homework?: boolean;
  can_manage_website?: boolean;
  can_view_accounting_only?: boolean;
  can_view_students_only?: boolean;
  can_view_results_only?: boolean;
  allowed_classes?: string[];
  assigned_sessions?: string[];
  teacher_id_number?: string;
  qualification?: string;
}

export interface Teacher {
  id: string;
  teacher_id_number?: string;
  biometric_id?: string;
  user_id?: string;
  institution_id: string;
  name: string;
  phone: string;
  pin?: string;
  designation?: string;
  qualification?: string;
  basic_salary?: number;
  monthly_salary?: number;
  salary_type?: 'monthly' | 'per_class';
  per_class_rate?: number;
  address?: string;
  join_date?: string;
  leave_date?: string;
  sort_order?: number;
  father_name?: string;
  mother_name?: string;
  date_of_birth?: string;
  blood_group?: string;
  nid_number?: string;
  gender?: string;
  email?: string;
  emergency_phone?: string;
  is_active: boolean;
  photo_url?: string;
  permissions?: TeacherPermissions;
  created_at: string;
}

export interface TeacherLectureLog {
  id: string;
  institution_id: string;
  teacher_id: string;
  class_id?: string | null;
  lecture_date: string;
  lecture_count: number;
  rate_snapshot: number;
  subject_note?: string | null;
  created_at?: string;
}

export interface StudentExtraBatch {
  id: string;
  institution_id: string;
  student_id: string;
  class_id: string;
  joined_date?: string | null;
  monthly_fee?: number | null;
  is_active: boolean;
  created_at?: string;
}

export interface ClassRoutine {
  id: string;
  institution_id: string;
  class_id: string;
  subject_name: string;
  teacher_id?: string;
  day: 'Saturday' | 'Sunday' | 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday';
  start_time: string;
  end_time: string;
  room_number?: string;
  is_break?: boolean;
  note?: string;
  created_at?: string;
  classes?: Class;
  teachers?: Teacher;
}

export type View = 
  | 'home' 
  | 'classes' 
  | 'account' 
  | 'students' 
  | 'student-details' 
  | 'student-form' 
  | 'teachers'
  | 'class-form' 
  | 'admin-panel' 
  | 'admin-institutions'
  | 'transactions' 
  | 'wallet-sms' 
  | 'admin-dashboard' 
  | 'admin-approvals' 
  | 'data-management' 
  | 'accounting' 
  | 'attendance'
  | 'exams'
  | 'final-results'
  | 'academic-year'
  | 'voice-broadcast'
  | 'sms-voice-menu'
  | 'academic-calendar'
  | 'tutorials'
  | 'admin-voice-service'
  | 'admin-tutorials'
  | 'messages'
  | 'library'
  | 'class-routine'
  | 'certificates'
  | 'id-cards'
  | 'super-account'
  | 'teacheraccount'
  | 'admission-form'
  | 'academic-documents'
  | 'profile-settings'
  | 'automation-permissions'
  | 'donations'
  | 'question-builder'
  | 'chat'
  | 'marketer-portal'
  | 'hifz-tracker'
  | 'hostel-management'
  | 'public-website'
  | 'coaching-inquiries';

export type HostelRoomGender = 'male' | 'female' | 'any';
export type HostelResidentialType = 'residential' | 'non_residential' | 'day_care';
export type HostelFeeCategory = 'full_paid' | 'half_free' | 'lillah_free';

export interface HostelRoom {
  id: string;
  institution_id: string;
  building_name: string;
  floor_name?: string | null;
  room_number: string;
  room_title?: string | null;
  gender: HostelRoomGender;
  capacity: number;
  monthly_seat_fee: number;
  warden_name?: string | null;
  warden_phone?: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface HostelAllocation {
  id: string;
  institution_id: string;
  student_id: string;
  room_id?: string | null;
  seat_number?: string | null;
  residential_type: HostelResidentialType;
  fee_category: HostelFeeCategory;
  monthly_boarding_fee: number;
  status: 'active' | 'vacated';
  allocated_at?: string | null;
  vacated_at?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export type HostelMealStatus = 'present' | 'half' | 'off';
export type HostelNightRollStatus = 'present' | 'leave' | 'absent';

export interface HostelMealLog {
  id?: string;
  institution_id: string;
  student_id: string;
  log_date: string; // YYYY-MM-DD
  morning?: HostelMealStatus;
  noon?: HostelMealStatus;
  night?: HostelMealStatus;
  morning_status?: HostelMealStatus;
  noon_status?: HostelMealStatus;
  night_status?: HostelMealStatus;
  night_roll_status?: HostelNightRollStatus | null;
  note?: string | null;
  notes?: string | null;
  recorded_by?: string | null;
  marked_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface HostelLeave {
  id: string;
  institution_id: string;
  student_id: string;
  start_date?: string | null;
  end_date?: string | null;
  from_date?: string | null;
  to_date?: string | null;
  leave_from?: string | null;
  leave_to?: string | null;
  out_date?: string | null;
  expected_return?: string | null;
  expected_return_date?: string | null;
  actual_return?: string | null;
  return_date?: string | null;
  reason?: string | null;
  guardian_name?: string | null;
  guardian_relation?: string | null;
  guardian_phone?: string | null;
  approved_by?: string | null;
  status?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface HifzRecord {
  id: string;
  institution_id: string;
  student_id: string;
  class_id: string;
  academic_year_id?: string | null;
  teacher_id?: string | null;
  record_date: string; // YYYY-MM-DD
  department: 'hifz' | 'nazera' | 'qaida';
  para_no?: number | null;
  surah_name?: string | null;
  page_from?: number | null;
  page_to?: number | null;
  lines_count?: number | null;
  sabqi_status?: 'done' | 'partial' | 'missed' | null;
  sabqi_pages?: number | null;
  amukhta_para?: string | number | null;
  amukhta_amount?: string | null;
  mistakes_lokma?: number | null;
  mistakes_tajweed?: number | null;
  grade?: 'mumtaz' | 'jayyid_jiddan' | 'jayyid' | 'iada' | null;
  remarks?: string | null;
  tilawat_status?: 'done' | 'partial' | 'none' | null;
  tilawat_amount?: string | null;
  sabina_completed?: boolean | null;
  sabina_paras?: string | null;
  sabina_grade?: 'mumtaz' | 'jayyid_jiddan' | 'jayyid' | 'iada' | null;
  created_at?: string;
  updated_at?: string;
}

export type ConversationType = 'direct' | 'class_group' | 'announcement' | 'teacher_staff' | 'custom_group';

export interface Conversation {
  id: string;
  institution_id: string;
  type: ConversationType;
  name?: string;
  avatar_url?: string;
  class_id?: string;
  section_id?: string;
  is_announcement_only?: boolean;
  created_by?: string;
  created_at: string;
  updated_at: string;
  metadata?: any;
  unread_count?: number;
  last_message?: ChatMessage;
  members?: ConversationMember[];
}

export interface ConversationMember {
  id: string;
  conversation_id: string;
  user_id: string;
  institution_id: string;
  member_role: 'owner' | 'admin' | 'member';
  joined_at: string;
  left_at?: string;
  last_read_message_id?: string;
  last_read_at?: string;
  is_muted?: boolean;
  is_pinned?: boolean;
  profile?: Profile;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  institution_id: string;
  sender_id: string;
  sender_name?: string;
  class_name?: string;
  client_message_id?: string;
  message: string;
  message_type: 'text' | 'image' | 'document' | 'voice' | 'system_event';
  attachment_url?: string;
  attachment_name?: string;
  attachment_size?: number;
  voice_duration?: number;
  reply_to_message_id?: string;
  reply_to_message?: {
    id: string;
    sender_id?: string;
    sender_name: string;
    message: string;
    message_type?: string;
  };
  is_edited?: boolean;
  edited_at?: string;
  is_deleted?: boolean;
  deleted_for_me?: boolean;
  is_starred?: boolean;
  is_parent?: boolean;
  sender_role?: string;
  delivered_at?: string;
  read_at?: string;
  read_by?: Array<{ user_id: string; user_name: string; role?: string; read_at: string }>;
  delivered_to?: Array<{ user_id: string; user_name: string; role?: string; delivered_at: string }>;
  created_at: string;
  updated_at?: string;
  sender_profile?: Profile;
  status?: 'pending' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
  synced?: 0 | 1;
  error?: string;
}

export interface ConversationSettings {
  isMuted?: boolean;
  muteUntil?: '8hours' | '1week' | 'always' | null;
  readReceipts?: boolean;
  mediaAutoDownload?: 'all' | 'wifi' | 'never';
  enterKeySends?: boolean;
  wallpaper?: 'default' | 'light' | 'dark' | 'mint' | 'emerald' | 'amber';
  isArchived?: boolean;
  isBlocked?: boolean;
}

// ---------------------------------------------------------------------------
// DEENORA CHAT V3: AUTOMATIC ARCHIVING & SUPABASE STORAGE OPTIMIZATION TYPES
// ---------------------------------------------------------------------------

export type ArchiveStatus = 'created' | 'verified' | 'cleaned_up' | 'failed';

export interface ChatArchiveMetadata {
  id: string; // archive_id (UUID)
  institution_id: string;
  conversation_id?: string; // specific conversation ID or 'all'
  conversation_name?: string;
  date_start: string; // ISO date string
  date_end: string; // ISO date string
  message_count: number;
  archive_size_bytes: number;
  compressed_size_bytes?: number;
  checksum: string; // SHA-256 hex string of encrypted payload
  encryption_version: string; // e.g. 'AES-256-GCM-V3'
  storage_location: 'supabase_storage' | 'local_encrypted' | 'google_drive';
  storage_path?: string;
  status: ArchiveStatus;
  crypto_metadata?: any;
  encrypted_package_url?: string;
  created_by?: string;
  verified_at?: string;
  cleaned_up_at?: string;
  created_at: string;
}

export interface ChatRetentionPolicy {
  institution_id: string;
  hot_retention_days: number; // default: 90 (0-90 days hot in Supabase)
  announcement_retention_mode: 'permanent' | 'days'; // default: 'permanent'
  announcement_retention_days?: number; // if mode is 'days', e.g. 365
  protect_pinned_messages: boolean; // default: true
  protect_starred_messages: boolean; // default: true
  auto_archive_enabled: boolean; // default: true
  archive_granularity: 'per_conversation_month' | 'per_institution_month' | 'per_academic_year';
  storage_destination: 'supabase_storage_cold' | 'local_encrypted' | 'google_drive';
  last_archive_run_at?: string;
  last_cleanup_run_at?: string;
  updated_at?: string;
}

export type ArchiveAuditAction =
  | 'archive_created'
  | 'archive_verified'
  | 'cleanup_started'
  | 'cleanup_completed'
  | 'cleanup_failed'
  | 'restore_performed';

export interface ChatArchiveAuditLog {
  id: string;
  institution_id: string;
  archive_id?: string;
  action: ArchiveAuditAction;
  affected_message_count?: number;
  date_range?: { start: string; end: string };
  details?: string;
  performed_by: string;
  created_at: string;
}

export interface ArchiveCandidateStats {
  total_supabase_messages: number;
  hot_messages_count: number;
  archive_candidate_count: number;
  oldest_message_date?: string;
  newest_message_date?: string;
  estimated_storage_bytes: number;
  verified_archives_count: number;
  cleaned_up_archives_count: number;
}

export interface ArchiveExecutionStep {
  step: 'identification' | 'packaging' | 'compression' | 'encryption' | 'checksum_verification' | 'metadata_recording' | 'cloud_cleanup';
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  details?: string;
}

export interface ArchiveExecutionResult {
  success: boolean;
  archive_metadata?: ChatArchiveMetadata;
  verified: boolean;
  cleaned_up_count: number;
  error?: string;
  steps: ArchiveExecutionStep[];
}

export interface Donation {
  id: string;
  institution_id: string;
  donor_id?: string;
  donor_name: string;
  donor_phone?: string;
  donor_address?: string;
  amount: number;
  fund_category: 'general' | 'zakat' | 'lillah' | 'development' | 'orphan' | 'ramadan' | 'sadaqah' | 'other' | string;
  payment_method: 'cash' | 'bkash' | 'nagad' | 'rocket' | 'bank' | 'other';
  receipt_no: string;
  donation_date: string;
  donation_month?: string;
  note?: string;
  prayer_request?: string;
  is_monthly_pledge?: boolean;
  ledger_synced?: boolean;
  ledger_id?: string;
  collected_by?: string;
  created_at: string;
}

export interface Donor {
  id: string;
  institution_id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  donor_type: 'general' | 'monthly' | 'permanent' | 'corporate';
  monthly_pledge_amount?: number;
  total_donated?: number;
  notes?: string;
  status: 'active' | 'inactive';
  created_at: string;
}

export interface Tutorial {
  id: string;
  title: string;
  url: string;
  youtube_url: string;
  category?: string;
  sort_order: number;
  created_at: string;
}

export interface AppState {
  currentView: View;
  selectedClassId?: string;
  selectedStudent?: Student;
  isEditing?: boolean;
  parentStudentId?: string;
}

export interface Transaction {
  id: string;
  institution_id: string;
  amount: number;
  transaction_id: string;
  sender_phone: string;
  description: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  sms_count?: number;
  module?: 'sms' | 'voice' | 'subscription';
  metadata?: any;
  institutions?: Institution;
  approved_at?: string;
}

export interface AdminSMSStock {
  id: string;
  remaining_sms: number;
  last_updated: string;
}

export interface SMSTemplate {
  id: string;
  institution_id: string | null;
  title: string;
  body: string;
  created_at: string;
  is_global?: boolean;
}

export interface CalendarEvent {
  id: string;
  institution_id: string;
  title: string;
  description?: string;
  event_date: string; // YYYY-MM-DD
  end_date?: string; // YYYY-MM-DD
  class_id?: string;
  class_ids?: string[];
  event_type: 'islamic' | 'madrasah' | 'holiday' | 'closed';
  created_at: string;
}

export interface SubscriptionPackage {
  id: string;
  name: string;
  rate: number;
  features: string[];
  sort_order: number;
  created_at?: string;
}

export interface SystemSettings {
  id: string;
  reve_api_key?: string;
  reve_secret_key?: string;
  reve_caller_id?: string;
  reve_client_id?: string;
  reve_non_masking_id?: string;
  automas_api_key?: string;
  automas_masking_sender_id?: string;
  automas_non_masking_sender_id?: string;
  sms_provider_config?: SmsProviderConfig;
  bkash_number?: string;
  nagad_number?: string;
  sms_rate: number;
  voice_rate: number;
  manager_permissions?: Profile['permissions'];
  support_number?: string;
  updated_at?: string;
  global_update_active?: boolean;
  global_update_message?: string;
  global_update_version?: number;
}

export interface CoachingQuickTestMark {
  obtained: number;
  absent?: boolean;
}

export interface CoachingQuickTest {
  id: string;
  institution_id: string;
  academic_year_id?: string | null;
  class_id: string;
  test_title: string;
  subject_name: string;
  test_date: string;
  full_marks: number;
  pass_marks?: number | null;
  marks_json?: Record<string, CoachingQuickTestMark> | null;
  sms_sent_at?: string | null;
  created_at?: string;
}

export type AdmissionInquiryStatus = 'new' | 'follow_up' | 'admitted' | 'lost';
export type AdmissionInquirySource = 'সরাসরি' | 'ফোন কল' | 'ফেসবুক' | 'রেফারেন্স' | string;

export interface AdmissionInquiry {
  id: string;
  institution_id: string;
  student_name: string;
  phone: string;
  guardian_name?: string | null;
  interested_class_id?: string | null;
  interested_batch_name?: string | null;
  source?: AdmissionInquirySource | null;
  status: AdmissionInquiryStatus;
  follow_up_date?: string | null;
  notes?: string | null;
  admitted_student_id?: string | null;
  created_at?: string;
  updated_at?: string;
}
