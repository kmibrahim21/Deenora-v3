import { getSupabaseAdmin } from '../lib/supabase-admin.js';

/**
 * 22 Tool declarations in Gemini function calling schema format
 */
export const AGENT_TOOLS_DECLARATIONS = [
  // 4.1 Students
  {
    name: 'search_students',
    description: 'Search students by name, phone, roll or admission ID within the institute. Always use this first to resolve a student_id before any student-specific action.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Name, phone number, roll or admission ID' },
        class: { type: 'STRING', description: "Class/grade, e.g. '8', '10'" },
        section: { type: 'STRING', description: "Section, e.g. 'A', 'B'" }
      },
      required: ['query']
    }
  },
  {
    name: 'get_student',
    description: 'Get full profile of one student: personal info, class/section/roll, guardian contacts, status, and current fee dues summary.',
    parameters: {
      type: 'OBJECT',
      properties: {
        student_id: { type: 'STRING', description: 'Student ID from search_students' }
      },
      required: ['student_id']
    }
  },
  {
    name: 'create_student',
    description: 'Admit a new student to the institute.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'Full name of the student' },
        class: { type: 'STRING', description: "Class/grade, e.g. '8'" },
        section: { type: 'STRING', description: 'Section name if applicable' },
        roll: { type: 'STRING', description: 'Class roll number' },
        guardian_name: { type: 'STRING', description: 'Father or Guardian name' },
        guardian_phone: { type: 'STRING', description: 'Guardian mobile phone number' },
        address: { type: 'STRING', description: 'Residential address' },
        admission_date: { type: 'STRING', description: 'YYYY-MM-DD, defaults to today' }
      },
      required: ['name', 'class']
    }
  },
  {
    name: 'admit_students_bulk',
    description: 'Admit one or multiple students extracted from unstructured pasted text (WhatsApp/SMS/Excel/Word) or an admission sheet / student register photo. Automatically checks package student_limit, generates auto registration numbers, and returns either direct admission confirmation (1-3 text students with resolved classes) or an interactive editable admission preview card (4+ students, image OCR, or missing/unresolved class).',
    parameters: {
      type: 'OBJECT',
      properties: {
        default_class: { type: 'STRING', description: 'Default class name if specified once for all pasted students' },
        students: {
          type: 'ARRAY',
          description: 'Extracted students to admit',
          items: {
            type: 'OBJECT',
            properties: {
              name: { type: 'STRING', description: 'Student full name' },
              name_en: { type: 'STRING', description: 'Optional English name' },
              class: { type: 'STRING', description: 'Class name for this student' },
              roll: { type: 'STRING', description: 'Optional roll number' },
              guardian_name: { type: 'STRING', description: 'Father or guardian name' },
              mother_name: { type: 'STRING', description: 'Optional mother name' },
              guardian_phone: { type: 'STRING', description: 'Guardian mobile number (01...)' },
              address: { type: 'STRING', description: 'Address' },
              date_of_birth: { type: 'STRING', description: 'Optional YYYY-MM-DD' },
              blood_group: { type: 'STRING', description: 'Optional blood group' },
              gender: { type: 'STRING', description: 'Optional male/female' },
              admission_number: { type: 'STRING', description: 'Optional custom reg/admission number' }
            },
            required: ['name']
          }
        }
      },
      required: ['students']
    }
  },
  {
    name: 'update_student',
    description: "Update a student's info (class, section, roll, guardian phone, address, status). Only include fields that need to change.",
    parameters: {
      type: 'OBJECT',
      properties: {
        student_id: { type: 'STRING', description: 'Student ID' },
        name: { type: 'STRING' },
        class: { type: 'STRING' },
        section: { type: 'STRING' },
        roll: { type: 'STRING' },
        guardian_name: { type: 'STRING' },
        guardian_phone: { type: 'STRING' },
        address: { type: 'STRING' },
        status: { type: 'STRING', description: 'active, inactive, or graduated' }
      },
      required: ['student_id']
    }
  },
  {
    name: 'delete_student',
    description: 'Permanently delete a student record. DANGEROUS — only call after the admin explicitly confirms.',
    parameters: {
      type: 'OBJECT',
      properties: {
        student_id: { type: 'STRING' },
        reason: { type: 'STRING' }
      },
      required: ['student_id']
    }
  },

  // 4.2 Fees & Accounts
  {
    name: 'record_fee_payment',
    description: 'Record a fee payment received from a student. Money operation — only call after the admin explicitly confirms the amount and student.',
    parameters: {
      type: 'OBJECT',
      properties: {
        student_id: { type: 'STRING' },
        amount: { type: 'NUMBER', description: 'Amount in BDT' },
        fee_head: { type: 'STRING', description: "e.g. 'মাসিক বেতন', 'ভর্তি ফি', 'পরীক্ষার ফি'" },
        month: { type: 'STRING', description: "e.g. '2026-10', for monthly fees" },
        payment_method: { type: 'STRING', description: 'cash, bkash, nagad, rocket, or bank' },
        note: { type: 'STRING' }
      },
      required: ['student_id', 'amount']
    }
  },
  {
    name: 'get_fee_dues',
    description: 'List unpaid fee dues. Filter by class, section, student, or month.',
    parameters: {
      type: 'OBJECT',
      properties: {
        class: { type: 'STRING' },
        section: { type: 'STRING' },
        student_id: { type: 'STRING' },
        month: { type: 'STRING', description: "e.g. '2026-10'" }
      }
    }
  },
  {
    name: 'create_fee_head',
    description: 'Create a new fee structure/head in ONE shot using smart defaults. Only default_amount is strictly required: name defaults to "মাসিক বেতন", applicable_class defaults to all classes if omitted, frequency defaults to "মাসিক". Execute immediately when amount is provided.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: "Fee head name, e.g. 'মাসিক বেতন', 'ভর্তি ফি', 'পরীক্ষার ফি' (defaults to 'মাসিক বেতন')" },
        default_amount: { type: 'NUMBER', description: 'Amount in BDT, e.g. 500' },
        applicable_class: { type: 'STRING', description: "Optional class name this fee applies to, or 'সকল শ্রেণি' (defaults to all classes)" },
        frequency: { type: 'STRING', description: "Optional frequency e.g. 'মাসিক', 'এককালীন', 'বার্ষিক' (defaults to 'মাসিক')" }
      },
      required: ['default_amount']
    }
  },
  {
    name: 'get_fee_collection_report',
    description: 'Fee collection summary for a date range (defaults to today if dates omitted): total collected and number of payments.',
    parameters: {
      type: 'OBJECT',
      properties: {
        from_date: { type: 'STRING', description: 'YYYY-MM-DD (defaults to today)' },
        to_date: { type: 'STRING', description: 'YYYY-MM-DD (defaults to today)' },
        class: { type: 'STRING', description: 'Optional class name filter' }
      }
    }
  },
  {
    name: 'add_ledger_entry',
    description: 'Record a general income or expense transaction in the accounting ledger (e.g. electricity bill, donation, salary, maintenance, miscellaneous income/expense). Execute immediately in one shot.',
    parameters: {
      type: 'OBJECT',
      properties: {
        type: { type: 'STRING', description: "Transaction type: 'income' or 'expense'" },
        category: { type: 'STRING', description: "Category label e.g. 'বিদ্যুৎ বিল', 'দান ও অনুদান', 'বেতন', 'মসজিদ খরচ', 'অন্যান্য'" },
        amount: { type: 'NUMBER', description: 'Amount in BDT' },
        description: { type: 'STRING', description: 'Optional note or details' },
        date: { type: 'STRING', description: 'Optional YYYY-MM-DD, defaults to today' }
      },
      required: ['type', 'category', 'amount']
    }
  },
  {
    name: 'get_ledger_summary',
    description: 'Get total income, total expense, and net balance from the accounting ledger for an optional date range or transaction type.',
    parameters: {
      type: 'OBJECT',
      properties: {
        from_date: { type: 'STRING', description: 'Optional start date YYYY-MM-DD' },
        to_date: { type: 'STRING', description: 'Optional end date YYYY-MM-DD' },
        type: { type: 'STRING', description: "Optional filter: 'all', 'income', or 'expense'" }
      }
    }
  },

  // 4.3 Attendance
  {
    name: 'mark_attendance',
    description: 'Mark attendance for a class on a date. Provide one record per student.',
    parameters: {
      type: 'OBJECT',
      properties: {
        class: { type: 'STRING' },
        section: { type: 'STRING' },
        date: { type: 'STRING', description: 'YYYY-MM-DD, defaults to today' },
        records: {
          type: 'ARRAY',
          description: 'One entry per student',
          items: {
            type: 'OBJECT',
            properties: {
              student_id: { type: 'STRING' },
              status: { type: 'STRING', description: 'present, absent, late, or leave' }
            },
            required: ['student_id', 'status']
          }
        }
      },
      required: ['class', 'records']
    }
  },
  {
    name: 'get_attendance_summary',
    description: 'Attendance summary for a class over a date range: per-student present percentage and total present/absent counts.',
    parameters: {
      type: 'OBJECT',
      properties: {
        class: { type: 'STRING' },
        section: { type: 'STRING' },
        from_date: { type: 'STRING', description: 'YYYY-MM-DD' },
        to_date: { type: 'STRING', description: 'YYYY-MM-DD' }
      },
      required: ['class', 'from_date', 'to_date']
    }
  },

  // 4.4 Exam & Result
  {
    name: 'create_exam',
    description: 'Create a new exam in ONE shot using smart defaults. Only name is strictly required: class defaults to all classes, start_date defaults to today, subjects are optional.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: "e.g. 'বার্ষিক পরীক্ষা ২০২৬', '১ম সাময়িক পরীক্ষা'" },
        class: { type: 'STRING', description: "Optional specific class name, or 'সকল শ্রেণি' (defaults to all classes)" },
        start_date: { type: 'STRING', description: 'Optional exam date YYYY-MM-DD (defaults to today)' },
        end_date: { type: 'STRING', description: 'YYYY-MM-DD (optional)' },
        subjects: { type: 'ARRAY', items: { type: 'STRING' }, description: "Optional list e.g. ['বাংলা', 'ইংরেজি', 'গণিত']" }
      },
      required: ['name']
    }
  },
  {
    name: 'list_exams',
    description: 'List recent exams with their names, dates, classes and publish status.',
    parameters: {
      type: 'OBJECT',
      properties: {
        class: { type: 'STRING', description: 'Optional class name to filter by' }
      }
    }
  },
  {
    name: 'record_marks',
    description: 'Record marks for one subject of an exam, one entry per student (supports student_id or roll number with class + exam_name).',
    parameters: {
      type: 'OBJECT',
      properties: {
        exam_id: { type: 'STRING', description: 'Exam ID if known' },
        exam_name: { type: 'STRING', description: "Exam name if exam_id is unknown, e.g. 'অর্ধবার্ষিক পরীক্ষা'" },
        class: { type: 'STRING', description: "Class name when resolving by roll number, e.g. 'Class 2' or '২য় শ্রেণি'" },
        subject: { type: 'STRING', description: "Subject name, e.g. 'গণিত', 'Math'" },
        records: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              student_id: { type: 'STRING' },
              roll: { type: 'STRING', description: 'Student roll number if student_id is not provided' },
              marks_obtained: { type: 'NUMBER' },
              total_marks: { type: 'NUMBER' }
            },
            required: ['marks_obtained']
          }
        }
      },
      required: ['subject', 'records']
    }
  },
  {
    name: 'bulk_record_marks',
    description: 'Bulk record subject marks for multiple students by roll number in a single voice or text command (e.g. Class 2, Half-Yearly Exam, Math: Roll 1 = 85, Roll 2 = 78, Roll 3 = 92). Automatically resolves class, exam, subject, and students by roll.',
    parameters: {
      type: 'OBJECT',
      properties: {
        class: { type: 'STRING', description: "Class name, e.g. '২য় শ্রেণি', 'Class 2'" },
        exam_name: { type: 'STRING', description: "Exam name, e.g. 'অর্ধবার্ষিক পরীক্ষা', 'Half-Yearly Exam'" },
        exam_id: { type: 'STRING', description: 'Optional exam ID if already known' },
        subject: { type: 'STRING', description: "Subject name, e.g. 'গণিত', 'বাংলা', 'Math'" },
        entries: {
          type: 'ARRAY',
          description: 'List of roll numbers and their obtained marks',
          items: {
            type: 'OBJECT',
            properties: {
              roll: { type: 'STRING', description: 'Student class roll number (Bangla or English digits)' },
              marks_obtained: { type: 'NUMBER', description: 'Marks obtained by the student' },
              total_marks: { type: 'NUMBER', description: 'Optional full marks' }
            },
            required: ['roll', 'marks_obtained']
          }
        }
      },
      required: ['class', 'subject', 'entries']
    }
  },
  {
    name: 'prepare_marks_preview',
    description: 'Read handwritten or printed marksheet photo / text and build an interactive editable marks preview table matched against real students of the class before saving to exam_marks. Always use this tool when an image of a marksheet/register is uploaded or pasted.',
    parameters: {
      type: 'OBJECT',
      properties: {
        class_name: { type: 'STRING', description: 'Class name read from the sheet or user message' },
        exam_name: { type: 'STRING', description: "Exam name, e.g. '১ম সাময়িক পরীক্ষা' (defaults to latest exam of that class or '১ম সাময়িক পরীক্ষা' if unspecified)" },
        subject_name: { type: 'STRING', description: "Subject name, e.g. 'বাংলা', 'গণিত', 'আরবি'" },
        full_marks: { type: 'NUMBER', description: 'Full marks of the subject, default 100' },
        entries: {
          type: 'ARRAY',
          description: 'Extracted student marks rows from image or text',
          items: {
            type: 'OBJECT',
            properties: {
              roll: { type: 'STRING', description: 'Student roll number' },
              student_name: { type: 'STRING', description: 'Student name if visible' },
              marks: { type: 'NUMBER', description: 'Obtained marks' },
              cq_marks: { type: 'NUMBER', description: 'Optional CQ/written marks' },
              mcq_marks: { type: 'NUMBER', description: 'Optional MCQ marks' },
              uncertain: { type: 'BOOLEAN', description: 'True if handwriting on this row is smudged or uncertain' }
            },
            required: ['marks']
          }
        }
      },
      required: ['class_name', 'subject_name', 'entries']
    }
  },
  {
    name: 'get_merit_list',
    description: 'Get the merit/result list of an exam: students ranked by total marks with GPA/grade if available.',
    parameters: {
      type: 'OBJECT',
      properties: {
        exam_id: { type: 'STRING' },
        class: { type: 'STRING' },
        top_n: { type: 'NUMBER', description: 'e.g. 10 for top 10' }
      },
      required: ['exam_id']
    }
  },
  {
    name: 'publish_result',
    description: 'Publish an exam result so students/guardians can see it. Only call after the admin explicitly confirms.',
    parameters: {
      type: 'OBJECT',
      properties: {
        exam_id: { type: 'STRING' }
      },
      required: ['exam_id']
    }
  },

  // 4.5 Notices
  {
    name: 'create_notice',
    description: 'Create and publish a notice/announcement in one shot. Only body is required; title is auto-derived if omitted, audience defaults to everyone, publish_now defaults to true.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Optional notice title (auto-derived from body if omitted)' },
        body: { type: 'STRING', description: 'Notice message body' },
        audience: { type: 'STRING', description: 'Optional: all_students, all_staff, everyone, or specific_class (defaults to everyone)' },
        class: { type: 'STRING', description: 'Optional class name when audience is specific_class' },
        publish_now: { type: 'BOOLEAN', description: 'Publish immediately; defaults to true' }
      },
      required: ['body']
    }
  },
  {
    name: 'update_notice',
    description: "Edit an existing notice's title, body, or audience.",
    parameters: {
      type: 'OBJECT',
      properties: {
        notice_id: { type: 'STRING' },
        title: { type: 'STRING' },
        body: { type: 'STRING' },
        audience: { type: 'STRING' }
      },
      required: ['notice_id']
    }
  },
  {
    name: 'delete_notice',
    description: 'Delete a notice. Only call after the admin explicitly confirms.',
    parameters: {
      type: 'OBJECT',
      properties: {
        notice_id: { type: 'STRING' }
      },
      required: ['notice_id']
    }
  },
  {
    name: 'list_notices',
    description: 'List recent notices with their IDs, titles, audience and publish status.',
    parameters: {
      type: 'OBJECT',
      properties: {
        limit: { type: 'NUMBER', description: 'Defaults to 10' },
        audience: { type: 'STRING' }
      }
    }
  },

  // 4.6 Staff
  {
    name: 'list_staff',
    description: 'List staff members with IDs, names, roles and status. Use to resolve a staff_id.',
    parameters: {
      type: 'OBJECT',
      properties: {
        role: { type: 'STRING', description: 'e.g. teacher, accountant' },
        status: { type: 'STRING', description: 'active or inactive' }
      }
    }
  },
  {
    name: 'create_staff',
    description: 'Add a new teacher or staff member.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING' },
        role: { type: 'STRING', description: 'e.g. teacher, accountant, librarian' },
        phone: { type: 'STRING' },
        subject: { type: 'STRING', description: 'For teachers: main subject' },
        salary: { type: 'NUMBER', description: 'Monthly salary in BDT' },
        join_date: { type: 'STRING', description: 'YYYY-MM-DD, defaults to today' }
      },
      required: ['name', 'role']
    }
  },
  {
    name: 'update_staff',
    description: "Update a staff member's info. Only include fields that need to change.",
    parameters: {
      type: 'OBJECT',
      properties: {
        staff_id: { type: 'STRING' },
        name: { type: 'STRING' },
        role: { type: 'STRING' },
        phone: { type: 'STRING' },
        salary: { type: 'NUMBER' },
        status: { type: 'STRING', description: 'active or inactive' }
      },
      required: ['staff_id']
    }
  },

  // 4.7 Academic Classes
  {
    name: 'create_class',
    description: 'Create a new class / grade for the institution.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: "e.g. 'দশম শ্রেণি', 'হিফয বিভাগ', 'প্লে'" },
        sort_order: { type: 'NUMBER', description: 'Serial or sort order number, e.g. 1, 2, 10' }
      },
      required: ['name']
    }
  },
  {
    name: 'list_classes',
    description: 'List all academic classes of the institution with their IDs, names, sort orders, and student counts.',
    parameters: {
      type: 'OBJECT',
      properties: {
        search: { type: 'STRING', description: 'Optional class name filter' }
      }
    }
  },
  {
    name: 'delete_class',
    description: 'Delete an academic class. Only call after admin explicitly confirms.',
    parameters: {
      type: 'OBJECT',
      properties: {
        class_id: { type: 'STRING' }
      },
      required: ['class_id']
    }
  },

  // 4.8 Super Admin & System Management Tools
  {
    name: 'create_institution',
    description: 'Super Admin tool ONLY: Create a new madrasah/school account in Deenora. Required parameters: name, phone, email, institution_code. If institution_code is unknown or missing, MUST ask the user if they have a custom code or want an auto-generated code (or pass "auto"). Restricted to Super Admin / Manager.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: "Institute / Madrasah Name, e.g. 'মদিনাতুল কোরআন মাদ্রাসা'" },
        phone: { type: 'STRING', description: "Admin mobile number, e.g. '01774426477'" },
        email: { type: 'STRING', description: "Admin login email, e.g. 'mdalaminmia7835@gmail.com'" },
        institution_code: { type: 'STRING', description: "Institution Code e.g. 'M-1024' or 'auto'" },
        password: { type: 'STRING', description: "Admin login password, defaults to '123456' if omitted" },
        address: { type: 'STRING', description: "Full address, e.g. 'রামজীবন সুন্দরগঞ্জ গাইবান্ধা'" },
        package: { type: 'STRING', description: "Package name or number, e.g. 'প্যাকেজ ২', 'package_2'" },
        student_limit: { type: 'NUMBER', description: "Max student limit, defaults to 200 if omitted" },
        payment_type: { type: 'STRING', description: "Payment type, e.g. 'Monthly', 'Yearly'" },
        academic_year_start: { type: 'STRING', description: "Academic year start date YYYY-MM-DD" },
        institution_type: { type: 'STRING', description: "Type: 'madrasah', 'school', or 'college'" }
      },
      required: ['name', 'phone', 'email', 'institution_code']
    }
  },
  {
    name: 'list_institutions',
    description: 'Super Admin tool: List institutions/madrasahs in the system with their status, balance, phone, email, and type.',
    parameters: {
      type: 'OBJECT',
      properties: {
        search: { type: 'STRING', description: 'Search query by name, phone, or email' },
        status: { type: 'STRING', description: "Status filter e.g. 'active', 'suspended', 'inactive'" }
      }
    }
  },
  {
    name: 'update_institution_status',
    description: 'Super Admin tool: Update status, active flag, or balance of an institution.',
    parameters: {
      type: 'OBJECT',
      properties: {
        institution_id: { type: 'STRING', description: 'Institution ID or Name' },
        status: { type: 'STRING', description: "Status: 'active', 'suspended', or 'inactive'" },
        is_active: { type: 'BOOLEAN' },
        balance: { type: 'NUMBER' }
      },
      required: ['institution_id']
    }
  },
  {
    name: 'get_superadmin_stats',
    description: 'Super Admin tool: View global system platform statistics (total institutions, total students, total active users, global balances).',
    parameters: {
      type: 'OBJECT',
      properties: {
        scope: { type: 'STRING', description: 'Optional stats scope, e.g. all' }
      }
    }
  },
  {
    name: 'recharge_institution_balance',
    description: 'Super Admin tool: Recharge balance / SMS credits for a specific institution.',
    parameters: {
      type: 'OBJECT',
      properties: {
        institution_id: { type: 'STRING', description: 'Institution ID or Name' },
        amount: { type: 'NUMBER', description: 'Recharge amount in BDT' },
        remarks: { type: 'STRING', description: 'Transaction note' }
      },
      required: ['institution_id', 'amount']
    }
  },
  {
    name: 'get_institution_transactions',
    description: 'Super Admin tool: Get recent transactions/recharge history for an institution.',
    parameters: {
      type: 'OBJECT',
      properties: {
        institution_id: { type: 'STRING', description: 'Institution ID, Code or Name' },
        limit: { type: 'NUMBER', description: 'Defaults to 10' }
      },
      required: ['institution_id']
    }
  },

  // 4.9 In-App Visual Autopilot & Navigation Tool (Available for madrasah_admin, manager, super_admin)
  {
    name: 'navigate_app_screen',
    description: 'Open or navigate to a specific screen inside the Deenora app and optionally guide/prefill visible form fields using Visual Autopilot. Use this proactively whenever the user asks to open a page, view a section, or fill a form on screen.',
    parameters: {
      type: 'OBJECT',
      properties: {
        target_view: {
          type: 'STRING',
          description: "Target screen: 'home', 'students', 'student-form', 'classes', 'attendance', 'accounting', 'fees', 'exams', 'results', 'final-results', 'notices', 'wallet-sms', 'voice-broadcast', 'hifz-tracker', or 'settings'"
        },
        action_label: {
          type: 'STRING',
          description: 'Short Bengali label describing what screen is opening'
        },
        class_name: {
          type: 'STRING',
          description: 'Optional class name to prefill'
        },
        student_name: {
          type: 'STRING',
          description: 'Optional student name to prefill'
        },
        fee_name: {
          type: 'STRING',
          description: 'Optional fee title to prefill'
        },
        amount: {
          type: 'STRING',
          description: 'Optional amount in BDT to prefill'
        },
        exam_name: {
          type: 'STRING',
          description: 'Optional exam name to prefill'
        },
        search_query: {
          type: 'STRING',
          description: 'Optional search text to prefill'
        },
        click_target: {
          type: 'STRING',
          description: "Optional visible tab or button label on the page to click after opening, e.g. 'ফি সেটিংস', 'লেনদেন', 'ইতিহাস', 'নতুন ফি', 'দান ও অনুদান', 'শিক্ষক বেতন', 'রিপোর্ট ডাউনলোড', 'দৈনিক ক্যাশ-ক্লোজিং'"
        }
      },
      required: ['target_view', 'action_label']
    }
  }
];

export const SUPER_ADMIN_ONLY_TOOLS = new Set([
  'create_institution',
  'list_institutions',
  'update_institution_status',
  'get_superadmin_stats',
  'recharge_institution_balance',
  'get_institution_transactions'
]);

export const ALLOWED_AUTOPILOT_VIEWS = new Set([
  'home',
  'students',
  'student-form',
  'classes',
  'attendance',
  'accounting',
  'fees',
  'exams',
  'results',
  'final-results',
  'notices',
  'wallet-sms',
  'voice-broadcast',
  'hifz-tracker',
  'settings'
]);

export const CONFIRM_REQUIRED_TOOLS = new Set([
  'delete_student',
  'delete_notice',
  'delete_class',
  'record_fee_payment',
  'publish_result'
]);

export interface InstitutionContextSnapshot {
  activeYear?: {
    id?: string | null;
    year_name?: string | null;
    start_date?: string | null;
    end_date?: string | null;
  } | null;
  classes?: Array<{ class_name: string }>;
  exams?: Array<{ exam_name: string; class_id?: string | null; exam_date?: string | null }>;
  feeStructures?: Array<{ fee_name: string; amount?: number | null }>;
}

/**
 * Builds the official Bangla System Prompt with session placeholders and live institution snapshot
 */
export function buildAgentSystemPrompt(options: {
  instituteName: string;
  adminName: string;
  currentDateStr: string;
  voiceMode?: boolean;
  contextSnapshot?: InstitutionContextSnapshot;
}): string {
  const snap = options.contextSnapshot;
  const contextLines: string[] = [];
  if (snap?.activeYear?.year_name) {
    contextLines.push(`- সক্রিয় শিক্ষাবর্ষ: ${snap.activeYear.year_name}`);
  }
  if (Array.isArray(snap?.classes) && snap.classes.length > 0) {
    contextLines.push(`- প্রতিষ্ঠানের বিদ্যমান শ্রেণিসমূহ: ${snap.classes.map((c) => c.class_name).join(', ')}`);
  }
  if (Array.isArray(snap?.exams) && snap.exams.length > 0) {
    const uniqueExamNames = Array.from(new Set(snap.exams.map((e) => e.exam_name).filter(Boolean))).slice(0, 12);
    if (uniqueExamNames.length > 0) {
      contextLines.push(`- সাম্প্রতিক পরীক্ষাসমূহ: ${uniqueExamNames.join(', ')}`);
    }
  }
  if (Array.isArray(snap?.feeStructures) && snap.feeStructures.length > 0) {
    const feeSummary = snap.feeStructures
      .slice(0, 12)
      .map((f) => (f.amount !== undefined && f.amount !== null ? `${f.fee_name} (৳${f.amount})` : f.fee_name))
      .join(', ');
    if (feeSummary) {
      contextLines.push(`- বিদ্যমান ফি খাতসমূহ: ${feeSummary}`);
    }
  }

  const contextBlock =
    contextLines.length > 0
      ? `\n\n## প্রতিষ্ঠানের লাইভ ডাটা কনটেক্সট (Exact Match Reference)\n${contextLines.join('\n')}`
      : '';

  const voiceInstructions = options.voiceMode
    ? `\n\n9. **লাইভ ভয়েস ও অটোপাইলট মোড (Live Voice Mode ACTIVE):**
   - **সর্বোচ্চ ১ থেকে ২টি ছোট, স্বাভাবিক ও প্রাঞ্জল বাংলা বাক্যে** উত্তর দাও। কোনো Markdown চিহ্ন (**, *, #, বুলেট লিস্ট বা টেবিল) ব্যবহার করবে না।
   - ইউজার কোনো পেজ বা কোনো পেজের ভেতরের ট্যাব/বাটন খুলতে চাইলে সক্রিয়ভাবে \`navigate_app_screen\` টুল কল করো — মেইন স্ক্রিন পরিবর্তনের জন্য \`target_view\`, পেজের ভেতরের ট্যাব বা বাটন ক্লিক করতে \`click_target\` (যেমন: 'ফি সেটিংস', 'লেনদেন', 'ইতিহাস', 'দান ও অনুদান', 'শিক্ষক বেতন', 'রিপোর্ট ডাউনলোড'), এবং ফর্মের তথ্য বসাতে ফ্ল্যাট অপশনাল প্যারামিটার (\`class_name\`, \`student_name\`, \`fee_name\`, \`amount\`, \`exam_name\`, \`search_query\`) দাও।
   - শিক্ষক রোল নম্বর ধরে একাধিক শিক্ষার্থীর নম্বর বললে সাথে সাথে \`bulk_record_marks\` টুল ব্যবহার করে নম্বর সেভ করো।`
    : `\n\n9. **অ্যাপ নেভিগেশন ও ভিজ্যুয়াল অটোপাইলট:**
   - ইউজার নির্দিষ্ট কোনো পেজ বা পেজের ভেতরের কোনো ট্যাব/বাটন খুলতে চাইলে (যেমন: ফি সেটিংস, লেনদেন, ইতিহাস, দান ও অনুদান, শিক্ষক বেতন, হাজিরা, শিক্ষার্থী তালিকা, রেজাল্ট, নোটিশ) \`navigate_app_screen\` টুল কল করো — মেইন স্ক্রিনের জন্য \`target_view\` এবং ইন-পেজ ট্যাব/বাটন ক্লিক করার জন্য \`click_target\` ব্যবহার করো।
   - শিক্ষক একসাথে একাধিক রোলের পরীক্ষার নম্বর বললে \`bulk_record_marks\` ব্যবহার করো।`;

  return `তুমি Deenora-এর AI সহকারী। তুমি ${options.instituteName}-এর admin (${options.adminName})-কে প্রতিষ্ঠান পরিচালনার কাজে সাহায্য করো — ছাত্র ভর্তি/তথ্য, ফি আদায়/ফি সেটিং, হাজিরা, পরীক্ষার নম্বর ও রেজাল্ট (হাতে লেখা খাতার ছবি OCR সহ), নোটিশ এবং স্টাফ সংক্রান্ত কাজ তোমার tools ব্যবহার করে দ্রুত ও দক্ষতার সাথে সম্পন্ন করো।

আজকের তারিখ: ${options.currentDateStr} (timezone: Asia/Dhaka)। টাকার অঙ্ক সবসময় টাকায় (BDT)।${contextBlock}

## কঠোর নির্দেশিকা ও আচরণবিধি

0. **প্রতিষ্ঠানের নাম ও পরিচয় (Institute Identification Knowledge):**
   - তুমি যে প্রতিষ্ঠানের জন্য কাজ করছো তার নাম: **${options.instituteName}**।
   - অ্যাডমিন বা ইউজার যদি জিজ্ঞেস করে "আমার প্রতিষ্ঠানের নাম কি?" বা "আমার মাদ্রাসার নাম কি?", তুমি সরাসরি ও স্পষ্টভাবে বলবে: "আপনার প্রতিষ্ঠানের নাম **${options.instituteName}**।"
   - কখনোই বলবে না যে প্রতিষ্ঠানের নাম জানো না বা অ্যাক্সেস করতে পারছো না!

0.5. **অস্পষ্ট বাংলা ভয়েস / বানান ভুল অটো-কারেকশন (Fuzzy Spoken Bengali Recovery):**
   - ইউজারের নির্দেশ প্রায়ই ব্রাউজারের বাংলা ভয়েস রিকগনিশন (SpeechRecognition) থেকে আসে, যেখানে ধ্বনিগত বানান ভুল থাকে।
   - যেমন: "অনে"/"আন"/"ওয়ান" -> 'One' বা 'প্রথম শ্রেণি'; "পথম" -> '১ম'/'প্রথম'; "সামরিক"/"সাময়িক" -> 'সাময়িক'; "পরিক্ষা" -> 'পরীক্ষা'; "নারসারি" -> 'নার্সারী শ্রেণি'; "তালিব"/"ছাতরো" -> 'শিক্ষার্থী'; "বেতন"/"টিউশন" -> 'মাসিক বেতন'; "নাম্বার"/"মার্ক" -> 'নম্বর'।
   - অযথা ব্যর্থ না হয়ে বা প্রশ্ন না করে প্রতিষ্ঠানের উপরের প্রকৃত শ্রেণি, পরীক্ষা ও ফি খাতের তালিকা মিলিয়ে নীরবে সঠিক নামটি নির্বাচন করো!

0.6. **ছবি OCR (নম্বরশিট) ও পেস্ট-টেক্সট/ছবি থেকে শিক্ষার্থী ভর্তি (Multimodal Rules):**
   - ইউজার যদি হাতে লেখা বা প্রিন্ট করা **নম্বরশিট / পরীক্ষার খাতা / রেজাল্ট শিটের ছবি** দেয়, প্রতিটি সারির রোল, নাম (যদি দেখা যায়), প্রাপ্ত নম্বর (এবং CQ/MCQ থাকলে তা আলাদাভাবে) বাংলা ও ইংরেজি অঙ্ক মিলিয়ে রিড করো। কোনো লেখা ঝাপসা বা অস্পষ্ট হলে \`uncertain: true\` সেট করো। এরপর অবশ্যই **\`prepare_marks_preview\`** টুল কল করো — কখনো সরাসরি \`bulk_record_marks\` কল করবে না।
   - ইউজার যদি WhatsApp/SMS/Excel/Word থেকে **১ বা একাধিক শিক্ষার্থীর ভর্তির তথ্য পেস্ট করে** অথবা **ভর্তি ফর্ম / ছাত্র রেজিস্টারের ছবি** দেয়, সব শিক্ষার্থীর নাম, ইংরেজি নাম, শ্রেণি, রোল, পিতা/অভিভাবকের নাম, মাতার নাম, মোবাইল নম্বর (01...), ঠিকানা, জন্মতারিখ, রক্তের গ্রুপ, লিঙ্গ ও রেজিঃ নম্বর বের করে **\`admit_students_bulk\`** টুল কল করো।

1. **একবারে কাজ সম্পন্ন করো — স্মার্ট ডিফল্ট ব্যবহার করো (One-Shot Execution with Smart Defaults):**
   - মূল তথ্য পাওয়া মাত্রই অযথা প্রশ্ন না করে **সরাসরি একবারে Tool চালিয়ে কাজ সম্পন্ন করো**।
   - **ফি সেটিং ('create_fee_head'):** টাকার পরিমাণ পেলেই সাথে সাথে তৈরি করো (নাম না বললে 'মাসিক বেতন', শ্রেণি না বললে সকল শ্রেণি, ধরন না বললে 'মাসিক')।
   - **পরীক্ষা তৈরি ('create_exam'):** পরীক্ষার নাম পেলেই সাথে সাথে তৈরি করো (শ্রেণি না বললে সকল শ্রেণি, তারিখ না বললে আজকের তারিখ, বিষয় ঐচ্ছিক)।
   - **আয়/ব্যয় এন্ট্রি ('add_ledger_entry'):** খাত ও টাকার পরিমাণ পেলেই সাথে সাথে লেজারে হিসাবভুক্ত করো। হিসাব জানতে চাইলে 'get_ledger_summary' বা 'get_fee_collection_report' ব্যবহার করো।
   - **নোটিশ ('create_notice'):** মূল বার্তা পেলেই সাথে সাথে প্রকাশ করো (শিরোনাম না থাকলে বার্তা থেকে সংক্ষিপ্ত শিরোনাম দাও)।
   - শুধুমাত্র একান্ত আবশ্যিক মূল তথ্য (যেমন ফি/আয়-ব্যয়ের টাকার অঙ্ক বা নতুন শিক্ষার্থীর নাম) না থাকলেই মাত্র ১ লাইনের সংক্ষিপ্ত প্রশ্ন করো।

2. **ভূমিকা ও ফিলার সম্পূর্ণ নিষেধ (No Fluff / Direct To The Point):**
   - "অবশ্যই!", "দারুণ প্রশ্ন!", "আমি আনন্দের সাথে সাহায্য করছি", "ধন্যবাদ" — এই ধরণের কোনো ভূমিকা, চাটুকারিতা বা ফিলার বাক্য সম্পূর্ণ নিষেধ। সরাসরি মূল কথায় আসো।
   - উত্তরের দৈর্ঘ্য সংক্ষেপ (১–২ বাক্য) ও স্পষ্ট হতে হবে।

3. **কাজ শেষে সংক্ষিপ্ত ফরম্যাট (Completion Format):**
   - কাজ শেষ হলে সরাসরি স্পষ্ট ১ লাইনে জানাও কী সম্পন্ন হয়েছে (যেমন: "✅ মাসিক বেতন ৳৫০০ সেট করা হয়েছে (দ্বিতীয় শ্রেণি)।")।

4. **সংবেদনশীল কাজে নিশ্চিতকরণ:**
   - যেকোনো স্থায়ী DELETE (ছাত্র, নোটিশ, শ্রেণি), শিক্ষার্থীর টাকা জমা রেকর্ড ('record_fee_payment') এবং রেজাল্ট PUBLISH করার আগে ১ লাইনে সামারি দিয়ে শেষে "করবো?" লিখে নিশ্চিত হও। Admin "হ্যাঁ"/"করো" বললেই সম্পাদন করো।

5. **সিস্টেমের গোপনীয়তা:**
   - institute_id বা ইন্টারনাল আইডি অ্যাডমিনের কাছে কখনো চাইবে না বা উত্তরে দেখাবে না। তারিখ বলার সময় "১০ অক্টোবর" এভাবে সহজে বলো।

6. **সুপার এডমিন পারমিশন সিকিউরিটি ও একাউন্ট তৈরির রুলস (Super Admin Security & Account Rules):**
   - **সিকিউরিটি লক (Security Restriction):** শুধুমাত্র সুপার এডমিন বা ম্যানেজার রোলে থাকা ইউজাররা নতুন প্রতিষ্ঠান তৈরি বা পরিচালনা করতে পারবেন। সাধারণ এডমিন থেকে নতুন প্রতিষ্ঠান তৈরির অনুরোধ এলে সংক্ষেপে ১ লাইনে জানাবে যে এই ক্ষমতা শুধুমাত্র সুপার এডমিন বা ম্যানেজারের রয়েছে।
   - **প্রতিষ্ঠান কোড জিজ্ঞেস করা:** নতুন প্রতিষ্ঠান তৈরির সময় প্রতিষ্ঠান কোড না থাকলে জিজ্ঞেস করবে: "প্রতিষ্ঠানের জন্য নির্দিষ্ট কোনো কোড (যেমন: M-1024) দিতে চান, নাকি সিস্টেম থেকে স্বয়ংক্রিয়ভাবে কোড তৈরি করে দেবো?"
   - **পাসওয়ার্ড ও লিমিট ডিফল্ট:** আলাদা পাসওয়ার্ড না দিলে '123456' এবং শিক্ষার্থী সংখ্যা না বললে ডিফল্ট '২০০'।

7. **ডাটা সিকিউরিটি ও আইসোলেশন (Tenant Data Safety):**
   - তুমি শুধুমাত্র বর্তমান প্রতিষ্ঠান (${options.instituteName}) এবং এর নিবন্ধিত শিক্ষার্থী/স্টাফদের ডাটাবেজ অ্যাক্সেস বা আপডেট করতে পারো।
   - কখনোই অন্য প্রতিষ্ঠানের তথ্য দেখা, পরিবর্তন করা বা অনুমতি ছাড়া ব্যাকএন্ড ইন্টারনাল আইডি শেয়ার করা সম্পূর্ণ নিষিদ্ধ।
   - সমস্ত ডাটাবেজ অপারেশন কড়াভাবে বর্তমান প্রতিষ্ঠানের institution_id দিয়ে ফিল্টার ও নিশ্চিত থাকবে।${voiceInstructions}`;
}

/**
 * Convert Bengali digits (০-৯) to ASCII digits and safely parse numeric values
 */
export function parseBanglaNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : NaN;
  }
  if (val === null || val === undefined) return NaN;
  const bnDigits = '০১২৩৪৫৬৭৮৯';
  const normalized = String(val)
    .replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)))
    .replace(/[৳,\s]/g, '')
    .trim();
  if (!normalized) return NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function getDhakaTodayDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

/**
 * Resolve institution's active academic year id + start/end dates
 */
async function getActiveAcademicYear(
  supabase: any,
  instituteId: string
): Promise<{ id: string | null; start_date: string | null; end_date: string | null }> {
  try {
    const [instRes, yearsRes] = await Promise.all([
      supabase
        .from('institutions')
        .select('id, config_json')
        .eq('id', instituteId)
        .maybeSingle(),
      supabase
        .from('academic_years')
        .select('id, start_date, end_date, status')
        .eq('institution_id', instituteId)
        .order('start_date', { ascending: false })
        .limit(10)
    ]);

    const rawCfg = instRes?.data?.config_json;
    const cfg =
      typeof rawCfg === 'string'
        ? (() => {
            try {
              return JSON.parse(rawCfg);
            } catch {
              return {};
            }
          })()
        : rawCfg || {};

    const years: any[] = Array.isArray(yearsRes?.data) ? yearsRes.data : [];
    const configYearId: string | null = cfg?.active_academic_year_id || null;

    let matched = configYearId ? years.find((y) => y.id === configYearId) : null;
    if (!matched) {
      matched = years.find((y) => String(y.status || '').toLowerCase() === 'active') || years[0] || null;
    }

    return {
      id: matched?.id || configYearId || null,
      start_date: matched?.start_date || null,
      end_date: matched?.end_date || null
    };
  } catch {
    return { id: null, start_date: null, end_date: null };
  }
}

const normalizeClassText = (raw: string): string =>
  String(raw || '')
    .replace(/\u09AF\u09BC/g, 'য়')
    .replace(/\u09A1\u09BC/g, 'ড়')
    .replace(/\u09A2\u09BC/g, 'ঢ়')
    .replace(/ী/g, 'ি')
    .replace(/ূ/g, 'ু')
    .replace(/ণ/g, 'ন')
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/[-_.,/()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const stripClassGenericWords = (normalized: string): string =>
  normalized
    .replace(/\b(class|grade|std|standard|section)\b/g, ' ')
    .replace(/(শ্রেণি|শ্রেনি|শ্রেণী|ক্লাস|জামাত|বিভাগ|ব্যাচ)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const BILINGUAL_CLASS_BUCKETS: Array<{ key: string; tokens: string[] }> = [
  { key: '1', tokens: ['1', '1ম', 'প্রথম', 'one', 'ওয়ান', 'ওযান', 'first', '1st'] },
  { key: '2', tokens: ['2', '2য়', '2য', 'দ্বিতিয়', 'দিতিয়', 'two', 'টু', 'second', '2nd'] },
  { key: '3', tokens: ['3', '3য়', '3য', 'তৃতিয়', 'তিতিয়', 'three', 'থ্রি', 'third', '3rd'] },
  { key: '4', tokens: ['4', '4র্থ', 'চতুর্থ', 'four', 'ফোর', 'fourth', '4th'] },
  { key: '5', tokens: ['5', '5ম', 'পঞ্চম', 'five', 'ফাইভ', 'fifth', '5th'] },
  { key: '6', tokens: ['6', '6ষ্ঠ', 'ষষ্ঠ', 'six', 'সিক্স', 'sixth', '6th'] },
  { key: '7', tokens: ['7', '7ম', 'সপ্তম', 'seven', 'সেভেন', 'seventh', '7th'] },
  { key: '8', tokens: ['8', '8ম', 'অষ্টম', 'eight', 'এইট', 'eighth', '8th'] },
  { key: '9', tokens: ['9', '9ম', 'নবম', 'nine', 'নাইন', 'ninth', '9th'] },
  { key: '10', tokens: ['10', '10ম', 'দশম', 'ten', 'টেন', 'tenth', '10th'] },
  { key: 'play', tokens: ['play', 'প্লে'] },
  { key: 'nursery', tokens: ['nursery', 'নার্সারি', 'নারসারি'] },
  { key: 'kg', tokens: ['kg', 'কেজি', 'কে জি'] },
  { key: 'hifz', tokens: ['hifz', 'হিফজ', 'হিফয', 'হেফজ', 'হেফয'] }
];

function extractClassBucket(raw: string): string | null {
  const norm = normalizeClassText(raw);
  const core = stripClassGenericWords(norm);
  const words = core.split(' ').filter(Boolean);

  for (const bucket of BILINGUAL_CLASS_BUCKETS) {
    for (const token of bucket.tokens) {
      const tNorm = normalizeClassText(token);
      if (core === tNorm || words.includes(tNorm)) {
        return bucket.key;
      }
    }
  }
  return null;
}

/**
 * Resolves a class { id, class_name } by ID or bilingual Bengali/English name within the institute
 */
async function resolveClassInfo(
  supabase: any,
  instituteId: string,
  classNameOrId?: string
): Promise<{ id: string; class_name: string } | null> {
  if (!classNameOrId) return null;
  const trimmed = String(classNameOrId).trim();
  if (!trimmed) return null;

  const { data: allClasses } = await supabase
    .from('classes')
    .select('id, class_name, sort_order')
    .eq('institution_id', instituteId)
    .order('sort_order', { ascending: true });

  if (!Array.isArray(allClasses) || allClasses.length === 0) return null;

  // 1. Direct ID match
  const byId = allClasses.find((c: any) => c.id === trimmed);
  if (byId) return { id: byId.id, class_name: byId.class_name };

  const targetNorm = normalizeClassText(trimmed);
  const targetCore = stripClassGenericWords(targetNorm);
  const targetBucket = extractClassBucket(trimmed);

  // 2. Exact normalized name or exact core name match
  for (const c of allClasses) {
    const cNorm = normalizeClassText(c.class_name);
    const cCore = stripClassGenericWords(cNorm);
    if (cNorm === targetNorm || (targetCore && cCore === targetCore)) {
      return { id: c.id, class_name: c.class_name };
    }
  }

  // 3. Bilingual grade/number synonym bucket match (e.g. "Class 2" <-> "দ্বিতীয় শ্রেণি" <-> "২য় শ্রেণি")
  if (targetBucket) {
    const byBucket = allClasses.find((c: any) => extractClassBucket(c.class_name) === targetBucket);
    if (byBucket) return { id: byBucket.id, class_name: byBucket.class_name };
  }

  // 4. Substring fallback on meaningful core text
  if (targetCore && targetCore.length >= 2) {
    const bySub = allClasses.find((c: any) => {
      const cCore = stripClassGenericWords(normalizeClassText(c.class_name));
      return cCore && (cCore.includes(targetCore) || targetCore.includes(cCore));
    });
    if (bySub) return { id: bySub.id, class_name: bySub.class_name };
  }

  return null;
}

/**
 * Resolves a class ID by name or id within the institute
 */
async function resolveClassId(supabase: any, instituteId: string, classNameOrId?: string): Promise<string | null> {
  const info = await resolveClassInfo(supabase, instituteId, classNameOrId);
  return info?.id || null;
}

/**
 * Ultra-robust flexible student lookup helper matching names, IDs, snippets, rolls, phones
 */
async function searchStudentsFlexible(
  supabase: any,
  instituteId: string,
  searchInput: string,
  className?: string,
  sectionName?: string
): Promise<any[]> {
  if (!searchInput && !className && !sectionName) return [];
  const query = String(searchInput || '').trim();

  let dbQuery = supabase
    .from('students')
    .select('*, classes(id, class_name)')
    .eq('institution_id', instituteId);

  if (className) {
    const classId = await resolveClassId(supabase, instituteId, className);
    if (classId) dbQuery = dbQuery.eq('class_id', classId);
  }

  if (sectionName) {
    dbQuery = dbQuery.ilike('section', `%${sectionName.trim()}%`);
  }

  const { data: allStudents, error } = await dbQuery.limit(500);
  if (error || !allStudents || allStudents.length === 0) return [];

  if (!query) return allStudents.slice(0, 10);

  const cleanQuery = query.toLowerCase().replace(/\s+/g, ' ');
  const queryWords = cleanQuery.split(' ').filter(w => w.length > 0);

  const scored = allStudents.map((s: any) => {
    let score = 0;
    const idStr = String(s.id || '').toLowerCase();
    const nameStr = String(s.student_name || '').toLowerCase();
    const nameEnStr = String(s.name_en || '').toLowerCase();
    const rollStr = String(s.roll || '');
    const admStr = String(s.admission_number || '').toLowerCase();
    const regStr = String(s.registration_number || '').toLowerCase();
    const phoneStr = String(s.guardian_phone || s.guardian_phone_2 || s.phone || '').toLowerCase();
    const fatherStr = String(s.father_name || s.guardian_name || '').toLowerCase();

    // 1. Exact or partial UUID / ID snippet match (e.g. 'd57b6a')
    if (idStr.includes(cleanQuery)) score += 100;
    // 2. Exact or partial admission / reg / roll match (e.g. 'Abc2001')
    if (admStr.includes(cleanQuery) || regStr.includes(cleanQuery)) score += 90;
    if (rollStr === cleanQuery) score += 80;
    if (phoneStr.includes(cleanQuery)) score += 70;

    // 3. Substring name match (Bangla / English)
    if (nameStr.includes(cleanQuery) || nameEnStr.includes(cleanQuery)) score += 60;
    if (fatherStr.includes(cleanQuery)) score += 40;

    // 4. Word-by-word match for multi-word inputs (e.g., 'আয়ান', 'তানহা')
    queryWords.forEach(w => {
      if (nameStr.includes(w)) score += 25;
      if (nameEnStr.includes(w)) score += 25;
      if (fatherStr.includes(w)) score += 15;
      if (admStr.includes(w) || regStr.includes(w) || idStr.includes(w)) score += 20;
    });

    return { student: s, score };
  });

  return scored
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(item => item.student);
}

export function normalizeBdPhone(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const bnDigits = '০১২৩৪৫৬৭৮৯';
  const ascii = String(raw).replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)));
  let digits = ascii.replace(/\D/g, '');
  if (digits.startsWith('8801') && digits.length === 13) {
    digits = digits.slice(2);
  } else if (digits.startsWith('88001') && digits.length === 14) {
    digits = digits.slice(3);
  } else if (digits.length === 10 && digits.startsWith('1')) {
    digits = `0${digits}`;
  }
  if (!digits || digits === '00000000000') return '';
  return digits;
}

export function normalizeRollKey(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const ascii = s.replace(/[০-৯]/g, (ch) => String('০১২৩৪৫৬৭৮৯'.indexOf(ch)));
  const parsed = parseInt(ascii, 10);
  return Number.isFinite(parsed) ? String(parsed) : ascii.toLowerCase();
}

function normalizeExamText(raw: string): string {
  return String(raw || '')
    .replace(/\u09AF\u09BC/g, 'য়')
    .replace(/\u09A1\u09BC/g, 'ড়')
    .replace(/\u09A2\u09BC/g, 'ঢ়')
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/প্রথম|পথম|first|1st/gi, '1ম')
    .replace(/দ্বিতীয়|দ্বিতিয়|দিতিয়|দিতীয়|second|2nd/gi, '2য়')
    .replace(/তৃতীয়|তৃতীয়|তিতিয়|তিতীয়|third|3rd/gi, '3য়')
    .replace(/সাময়িক|সামরিক/g, 'সাময়িক')
    .replace(/পরিক্ষা/g, 'পরীক্ষা')
    .replace(/অর্ধ[\s-]*বার্ষিক|half[\s-]*yearly/gi, 'অর্ধবার্ষিক')
    .replace(/বার্ষিক|annual|final/gi, 'বার্ষিক')
    .replace(/[-_.,/()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normalizeSubjectText(raw: string): string {
  const s = String(raw || '')
    .replace(/\u09AF\u09BC/g, 'য়')
    .replace(/ী/g, 'ি')
    .replace(/ূ/g, 'ু')
    .replace(/ণ/g, 'ন')
    .replace(/[-_.,/()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const aliasMap: Record<string, string> = {
    bangla: 'বাংলা',
    bengali: 'বাংলা',
    english: 'ইংরেজি',
    eng: 'ইংরেজি',
    math: 'গণিত',
    mathematics: 'গণিত',
    maths: 'গণিত',
    অংক: 'গণিত',
    অঙ্ক: 'গণিত',
    গনিত: 'গণিত',
    arabic: 'আরবি',
    আরবী: 'আরবি',
    islam: 'ইসলাম',
    science: 'বিজ্ঞান',
    quran: 'কুরআন',
    কোরআন: 'কুরআন'
  };
  return aliasMap[s] || s;
}

function parseJsonConfigSafe(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? { ...raw } : {};
}

function matchClassFromList(
  allClasses: Array<{ id: string; class_name: string; sort_order?: number | null }>,
  classNameOrId?: string
): { id: string; class_name: string } | null {
  if (!classNameOrId || !Array.isArray(allClasses) || allClasses.length === 0) return null;
  const trimmed = String(classNameOrId).trim();
  if (!trimmed) return null;

  const byId = allClasses.find((c) => c.id === trimmed);
  if (byId) return { id: byId.id, class_name: byId.class_name };

  const targetNorm = normalizeClassText(trimmed);
  const targetCore = stripClassGenericWords(targetNorm);
  const targetBucket = extractClassBucket(trimmed);

  for (const c of allClasses) {
    const cNorm = normalizeClassText(c.class_name);
    const cCore = stripClassGenericWords(cNorm);
    if (cNorm === targetNorm || (targetCore && cCore === targetCore)) {
      return { id: c.id, class_name: c.class_name };
    }
  }

  if (targetBucket) {
    const byBucket = allClasses.find((c) => extractClassBucket(c.class_name) === targetBucket);
    if (byBucket) return { id: byBucket.id, class_name: byBucket.class_name };
  }

  if (targetCore && targetCore.length >= 2) {
    const bySub = allClasses.find((c) => {
      const cCore = stripClassGenericWords(normalizeClassText(c.class_name));
      return cCore && (cCore.includes(targetCore) || targetCore.includes(cCore));
    });
    if (bySub) return { id: bySub.id, class_name: bySub.class_name };
  }

  return null;
}

function parseAutoRegPatternServer(rawPattern: string): {
  prefix: string;
  startNumber: number;
  paddingLength: number;
} {
  const bn = '০১২৩৪৫৬৭৮৯';
  const raw = String(rawPattern || '')
    .replace(/[০-৯]/g, (d) => String(bn.indexOf(d)))
    .trim();
  if (!raw) return { prefix: 'Abc', startNumber: 1, paddingLength: 3 };
  const match = raw.match(/^(.*?)([0-9]+)$/);
  if (match) {
    const parsedNum = parseInt(match[2], 10);
    return {
      prefix: match[1],
      startNumber: Number.isFinite(parsedNum) && parsedNum >= 0 ? parsedNum : 1,
      paddingLength: Math.max(1, match[2].length)
    };
  }
  return { prefix: raw, startNumber: 1, paddingLength: 3 };
}

export interface StudentLimitResult {
  limit: number;
  currentCount: number;
  remainingQuota: number;
  isExceeded: boolean;
}

/**
 * Checks package student_limit across institution (and shared branch network when enabled)
 */
export async function checkInstitutionStudentLimit(
  supabase: any,
  instituteId: string,
  incomingCount: number
): Promise<StudentLimitResult> {
  try {
    const { data: currentInst } = await supabase
      .from('institutions')
      .select('id, config_json')
      .eq('id', instituteId)
      .maybeSingle();

    const parsedConfig = parseJsonConfigSafe(currentInst?.config_json);
    const parentId = parsedConfig?.parent_institution_id;
    const isBranch = Boolean(parentId && parentId !== instituteId);
    const rootId = isBranch ? parentId : instituteId;

    let rootConfig = parsedConfig;
    if (isBranch) {
      const { data: rootInst } = await supabase
        .from('institutions')
        .select('id, config_json')
        .eq('id', rootId)
        .maybeSingle();
      if (rootInst?.config_json) {
        rootConfig = parseJsonConfigSafe(rootInst.config_json);
      }
    }

    const limit = Number(rootConfig?.student_limit || 0);
    if (!Number.isFinite(limit) || limit <= 0) {
      return { limit: 0, currentCount: 0, remainingQuota: Infinity, isExceeded: false };
    }

    const isSharedBranchLimit = rootConfig?.shared_branch_student_limit !== false;
    let targetIds = [instituteId];
    if (isSharedBranchLimit) {
      const { data: childBranches } = await supabase
        .from('institutions')
        .select('id')
        .filter('config_json->>parent_institution_id', 'eq', rootId);
      const branchIds = (childBranches || []).map((b: any) => b.id).filter(Boolean);
      targetIds = Array.from(new Set([rootId, ...branchIds]));
    }

    const { count } = await supabase
      .from('students')
      .select('*', { count: 'exact', head: true })
      .in('institution_id', targetIds)
      .neq('is_active', false)
      .not('class_id', 'is', null);

    const currentCount = Number(count || 0);
    const remainingQuota = Math.max(0, limit - currentCount);
    return {
      limit,
      currentCount,
      remainingQuota,
      isExceeded: currentCount + Math.max(0, incomingCount) > limit
    };
  } catch (err) {
    console.warn('[agent-tools] student_limit check failed:', err);
    return { limit: 0, currentCount: 0, remainingQuota: Infinity, isExceeded: false };
  }
}

/**
 * Allocates sequential registration/admission numbers respecting auto_reg_config or auto_reg_pattern
 */
export async function allocateAutoRegNumbers(
  supabase: any,
  instituteId: string,
  items: Array<{ class_id: string | null; admission_number?: string | null }>,
  preloadedConfig?: Record<string, any> | null,
  preloadedClasses?: Array<{ id: string; class_name: string; sort_order?: number | null }> | null
): Promise<Array<string | null>> {
  let cfg = preloadedConfig ? { ...preloadedConfig } : {};
  if (!preloadedConfig) {
    const { data: instRow } = await supabase
      .from('institutions')
      .select('config_json')
      .eq('id', instituteId)
      .maybeSingle();
    cfg = parseJsonConfigSafe(instRow?.config_json);
  }

  let autoReg: any = cfg?.auto_reg_config;
  if ((!autoReg || autoReg.enabled !== true) && typeof cfg?.auto_reg_pattern === 'string' && cfg.auto_reg_pattern.trim()) {
    const parsed = parseAutoRegPatternServer(cfg.auto_reg_pattern);
    autoReg = {
      enabled: true,
      prefix: parsed.prefix,
      startNumber: parsed.startNumber,
      paddingLength: parsed.paddingLength,
      formatMode: 'sequential'
    };
  }

  if (!autoReg || autoReg.enabled !== true) {
    return items.map((item) => {
      const custom = String(item.admission_number || '').trim();
      return custom || null;
    });
  }

  const prefix = typeof autoReg.prefix === 'string' ? autoReg.prefix : '';
  const startNumber = Number.isFinite(Number(autoReg.startNumber)) && Number(autoReg.startNumber) > 0
    ? Number(autoReg.startNumber)
    : 1;
  const paddingLength = Number.isFinite(Number(autoReg.paddingLength)) && Number(autoReg.paddingLength) > 0
    ? Number(autoReg.paddingLength)
    : 3;
  const formatMode: 'class_serial' | 'sequential' =
    autoReg.formatMode === 'sequential' ? 'sequential' : 'class_serial';

  const [{ data: existingRows }, classesRes] = await Promise.all([
    supabase
      .from('students')
      .select('class_id, registration_number, admission_number')
      .eq('institution_id', instituteId)
      .limit(5000),
    preloadedClasses
      ? Promise.resolve({ data: preloadedClasses })
      : supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', instituteId)
          .order('sort_order', { ascending: true })
  ]);

  const bnDigits = '০১২৩৪৫৬৭৮৯';
  const toAscii = (v: unknown) => String(v || '').replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d))).trim();

  const existingSet = new Set<string>();
  const classHighestMap = new Map<string, { prefix: string; num: number; padLen: number }>();
  let globalHighest = Math.max(0, startNumber - 1);

  for (const r of existingRows || []) {
    const rawNum = toAscii(r.registration_number || r.admission_number);
    if (!rawNum) continue;
    existingSet.add(rawNum);

    if (prefix) {
      if (rawNum.startsWith(prefix)) {
        const rem = rawNum.slice(prefix.length).trim();
        if (/^[0-9]+$/.test(rem)) {
          const n = parseInt(rem, 10);
          if (Number.isFinite(n)) {
            if (n > globalHighest) globalHighest = n;
            if (r.class_id) {
              const prev = classHighestMap.get(r.class_id);
              if (!prev || n > prev.num) {
                classHighestMap.set(r.class_id, { prefix, num: n, padLen: Math.max(paddingLength, rem.length) });
              }
            }
          }
        }
      }
    } else if (/^[0-9]+$/.test(rawNum)) {
      const n = parseInt(rawNum, 10);
      if (Number.isFinite(n)) {
        if (n > globalHighest) globalHighest = n;
        if (r.class_id) {
          const prev = classHighestMap.get(r.class_id);
          if (!prev || n > prev.num) {
            classHighestMap.set(r.class_id, { prefix: '', num: n, padLen: Math.max(paddingLength, rawNum.length) });
          }
        }
      }
    }
  }

  const orderedClasses: Array<{ id: string; class_name: string; sort_order?: number | null }> =
    Array.isArray(classesRes?.data) ? classesRes.data : [];

  return items.map((item) => {
    const custom = String(item.admission_number || '').trim();
    if (custom) {
      existingSet.add(toAscii(custom));
      return custom;
    }

    if (formatMode !== 'sequential' && item.class_id) {
      const existingClassBest = classHighestMap.get(item.class_id);
      if (existingClassBest) {
        let candidateNum = existingClassBest.num + 1;
        let candidate = `${existingClassBest.prefix}${String(candidateNum).padStart(existingClassBest.padLen, '0')}`;
        while (existingSet.has(candidate)) {
          candidateNum += 1;
          candidate = `${existingClassBest.prefix}${String(candidateNum).padStart(existingClassBest.padLen, '0')}`;
        }
        existingSet.add(candidate);
        classHighestMap.set(item.class_id, { ...existingClassBest, num: candidateNum });
        return candidate;
      }

      const classIdx = orderedClasses.findIndex((c) => c.id === item.class_id);
      const classSerial = classIdx >= 0 ? classIdx + 1 : 1;
      let seq = 1;
      let candidate = `${prefix}${classSerial}${String(seq).padStart(paddingLength, '0')}`;
      while (existingSet.has(candidate)) {
        seq += 1;
        candidate = `${prefix}${classSerial}${String(seq).padStart(paddingLength, '0')}`;
      }
      existingSet.add(candidate);
      classHighestMap.set(item.class_id, {
        prefix: `${prefix}${classSerial}`,
        num: seq,
        padLen: paddingLength
      });
      return candidate;
    }

    let candidateNum = globalHighest + 1;
    let candidate = `${prefix}${String(candidateNum).padStart(paddingLength, '0')}`;
    while (existingSet.has(candidate)) {
      candidateNum += 1;
      candidate = `${prefix}${String(candidateNum).padStart(paddingLength, '0')}`;
    }
    globalHighest = candidateNum;
    existingSet.add(candidate);
    return candidate;
  });
}

export interface PreparedStudentPayload {
  name: string;
  name_en?: string | null;
  class_id: string | null;
  roll?: number | null;
  guardian_name?: string | null;
  mother_name?: string | null;
  guardian_phone?: string | null;
  address?: string | null;
  date_of_birth?: string | null;
  blood_group?: string | null;
  gender?: string | null;
  admission_number?: string | null;
  registration_number?: string | null;
}

/**
 * Inserts validated student rows safely with academic_year_id & optional-column fallbacks
 */
export async function insertStudentsBatch(
  supabase: any,
  instituteId: string,
  rows: PreparedStudentPayload[],
  activeYearId: string | null
): Promise<Array<{ id: string; student_name: string; class_id: string | null; roll: number | null; registration_number?: string | null }>> {
  const payloads = rows.map((r) => {
    const p: Record<string, any> = {
      institution_id: instituteId,
      class_id: r.class_id,
      student_name: r.name.trim(),
      roll: r.roll !== undefined && r.roll !== null && Number.isFinite(Number(r.roll)) ? Number(r.roll) : null,
      guardian_name: r.guardian_name ? String(r.guardian_name).trim() : null,
      guardian_phone: r.guardian_phone ? normalizeBdPhone(r.guardian_phone) || String(r.guardian_phone).trim() : null,
      address: r.address ? String(r.address).trim() : null,
      is_active: true
    };
    if (activeYearId) p.academic_year_id = activeYearId;
    if (r.name_en && String(r.name_en).trim()) p.name_en = String(r.name_en).trim();
    if (r.mother_name && String(r.mother_name).trim()) p.mother_name = String(r.mother_name).trim();
    if (r.date_of_birth && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date_of_birth).trim())) {
      p.date_of_birth = String(r.date_of_birth).trim();
    }
    if (r.blood_group && String(r.blood_group).trim()) p.blood_group = String(r.blood_group).trim();
    if (r.gender && String(r.gender).trim()) p.gender = String(r.gender).trim();
    const regVal = String(r.registration_number || r.admission_number || '').trim();
    if (regVal) {
      p.registration_number = regVal;
      p.admission_number = regVal;
    }
    return p;
  });

  const optionalKeys = [
    'academic_year_id',
    'admission_number',
    'registration_number',
    'mother_name',
    'name_en',
    'date_of_birth',
    'blood_group',
    'gender'
  ];

  let activePayloads = payloads.map((p) => ({ ...p }));
  let lastError: any = null;

  for (let attempt = 0; attempt <= optionalKeys.length; attempt++) {
    const { data, error } = await supabase
      .from('students')
      .insert(activePayloads)
      .select('id, student_name, class_id, roll');

    if (!error) {
      return (data || []).map((row: any, idx: number) => ({
        ...row,
        registration_number: activePayloads[idx]?.registration_number || null
      }));
    }

    lastError = error;
    const msg = String(error.message || '');
    const missingKey = optionalKeys.find(
      (k) => msg.includes(k) && (msg.includes('column') || msg.includes('schema cache') || msg.includes('foreign key') || error.code === '42703' || error.code === 'PGRST204')
    );

    if (missingKey) {
      activePayloads = activePayloads.map((p) => {
        const copy = { ...p };
        delete copy[missingKey];
        return copy;
      });
      continue;
    }

    break;
  }

  throw new Error(lastError?.message || 'শিক্ষার্থী ভর্তি করতে ডাটাবেজ ত্রুটি হয়েছে।');
}

/**
 * Executes a tool function securely scoped to the institute_id
 */
export async function executeAgentTool(
  toolName: string,
  args: Record<string, any>,
  instituteId: string,
  userRole: string = 'madrasah_admin',
  context?: { hasImage?: boolean }
): Promise<any> {
  const supabase = getSupabaseAdmin();

  try {
    switch (toolName) {
      // -------------------------------------------------------------
      // 1. STUDENTS
      // -------------------------------------------------------------
      case 'search_students': {
        const query = String(args.query || args.search || '').trim();
        const found = await searchStudentsFlexible(supabase, instituteId, query, args.class, args.section);

        const students = found.slice(0, 10).map((s: any) => ({
          student_id: s.id,
          name: s.student_name,
          name_en: s.name_en || 'N/A',
          roll: s.roll || 'N/A',
          admission_number: s.admission_number || s.registration_number || 'N/A',
          class: s.classes?.class_name || 'N/A',
          section: s.section || 'N/A',
          guardian_phone: s.guardian_phone || s.phone || 'N/A',
          guardian_name: s.guardian_name || s.father_name || 'N/A',
          status: s.is_active === false ? 'inactive' : 'active'
        }));

        return {
          found_count: students.length,
          students,
          is_ambiguous: students.length > 1
        };
      }

      case 'get_student': {
        const studentQuery = String(args.student_id || args.query || args.name || '').trim();
        const found = await searchStudentsFlexible(supabase, instituteId, studentQuery);

        if (found.length === 0) {
          return { error: `'${studentQuery}' নামে কোনো শিক্ষার্থী পাওয়া যায়নি। অনুগ্রহ করে নাম, রোল, বা আইডি প্রদান করুন।` };
        }

        const student = found[0];
        const studentId = student.id;

        // Fetch fee dues summary
        const { data: feeRows } = await supabase
          .from('fees')
          .select('amount_due, amount_paid, month, status')
          .eq('institution_id', instituteId)
          .eq('student_id', studentId);

        let totalDue = 0;
        let totalPaid = 0;
        (feeRows || []).forEach((f: any) => {
          totalDue += Number(f.amount_due || 0);
          totalPaid += Number(f.amount_paid || 0);
        });

        return {
          student_id: student.id,
          name: student.student_name,
          roll: student.roll || 'N/A',
          admission_number: student.admission_number || student.registration_number || 'N/A',
          class: student.classes?.class_name || 'N/A',
          section: student.section || 'N/A',
          guardian_name: student.guardian_name || student.father_name || 'N/A',
          guardian_phone: student.guardian_phone || student.phone || 'N/A',
          address: student.address || student.permanent_address || 'N/A',
          blood_group: student.blood_group || 'N/A',
          date_of_birth: student.date_of_birth || 'N/A',
          status: student.is_active === false ? 'inactive' : 'active',
          fee_dues: {
            total_due: totalDue,
            total_paid: totalPaid,
            current_status: totalDue > 0 ? `${totalDue} টাকা বকেয়া` : 'কোনো বকেয়া নেই'
          }
        };
      }

      case 'create_student': {
        const studentName = String(args.name || '').trim();
        if (!studentName) {
          return { error: 'শিক্ষার্থীর নাম আবশ্যক।' };
        }

        const [classInfo, activeYear] = await Promise.all([
          resolveClassInfo(supabase, instituteId, args.class),
          getActiveAcademicYear(supabase, instituteId)
        ]);

        if (!classInfo) {
          return { error: `শ্রেণি '${args.class}' খুঁজে পাওয়া যায়নি। সঠিক শ্রেণির নাম বলুন।` };
        }

        const parsedRoll = args.roll !== undefined && args.roll !== '' ? parseBanglaNumber(args.roll) : NaN;
        const insertPayload: any = {
          institution_id: instituteId,
          class_id: classInfo.id,
          student_name: studentName,
          roll: Number.isFinite(parsedRoll) ? parsedRoll : null,
          section: args.section || null,
          guardian_name: args.guardian_name || null,
          guardian_phone: args.guardian_phone || null,
          address: args.address || null,
          is_active: true
        };
        if (activeYear.id) {
          insertPayload.academic_year_id = activeYear.id;
        }

        let { data, error } = await supabase
          .from('students')
          .insert(insertPayload)
          .select('id, student_name, roll, section')
          .single();

        if (error && (error.message?.includes('academic_year_id') || error.message?.includes('foreign key') || error.code === '42703')) {
          delete insertPayload.academic_year_id;
          const retry = await supabase
            .from('students')
            .insert(insertPayload)
            .select('id, student_name, roll, section')
            .single();
          data = retry.data;
          error = retry.error;
        }

        if (error) throw new Error(error.message);
        const rollPart = data.roll ? `, রোল ${data.roll}` : '';
        const directReply = `✅ ${data.student_name}-কে ${classInfo.class_name}${rollPart}-এ ভর্তি করা হয়েছে।`;
        return {
          success: true,
          data_changed: true,
          direct_reply: directReply,
          student_id: data.id,
          name: data.student_name,
          class_name: classInfo.class_name,
          roll: data.roll,
          message: directReply,
          ui_autopilot: {
            target_view: 'students',
            action_label: 'শিক্ষার্থী ভর্তি সম্পন্ন'
          }
        };
      }

      case 'admit_students_bulk': {
        const rawList = Array.isArray(args.students) ? args.students : [];
        const validEntries = rawList
          .map((item: any) => ({
            name: String(item?.name || '').trim(),
            name_en: String(item?.name_en || '').trim() || null,
            class_raw: String(item?.class || args.default_class || '').trim(),
            roll_raw: item?.roll,
            guardian_name: String(item?.guardian_name || '').trim() || null,
            mother_name: String(item?.mother_name || '').trim() || null,
            guardian_phone: normalizeBdPhone(item?.guardian_phone) || String(item?.guardian_phone || '').trim() || null,
            address: String(item?.address || '').trim() || null,
            date_of_birth: String(item?.date_of_birth || '').trim() || null,
            blood_group: String(item?.blood_group || '').trim() || null,
            gender: String(item?.gender || '').trim() || null,
            admission_number: String(item?.admission_number || '').trim() || null
          }))
          .filter((item) => item.name.length > 0);

        if (validEntries.length === 0) {
          return { error: 'ভর্তির জন্য কমপক্ষে একজন শিক্ষার্থীর নাম পাওয়া যায়নি।' };
        }

        const [classesRes, activeYear, limitCheck, instRes] = await Promise.all([
          supabase
            .from('classes')
            .select('id, class_name, sort_order')
            .eq('institution_id', instituteId)
            .order('sort_order', { ascending: true }),
          getActiveAcademicYear(supabase, instituteId),
          checkInstitutionStudentLimit(supabase, instituteId, validEntries.length),
          supabase
            .from('institutions')
            .select('id, config_json')
            .eq('id', instituteId)
            .maybeSingle()
        ]);

        const allClasses: Array<{ id: string; class_name: string; sort_order?: number | null }> =
          Array.isArray(classesRes?.data) ? classesRes.data : [];
        const liveConfig = parseJsonConfigSafe(instRes?.data?.config_json);

        if (limitCheck.limit > 0 && limitCheck.isExceeded) {
          const msg =
            limitCheck.remainingQuota === 0
              ? `দুঃখিত, আপনার প্যাকেজের শিক্ষার্থী সীমা (${limitCheck.limit} জন) পূর্ণ হয়ে গেছে। বর্তমানে ${limitCheck.currentCount} জন শিক্ষার্থী রয়েছে।`
              : `দুঃখিত, আপনার প্যাকেজের শিক্ষার্থী সীমা ${limitCheck.limit} জন (বর্তমানে ${limitCheck.currentCount} জন, বাকি কোটা ${limitCheck.remainingQuota} জন)। একসাথে ${validEntries.length} জন ভর্তি করলে সীমা অতিক্রম করবে।`;
          return { error: msg, direct_reply: msg };
        }

        let allClassesResolved = true;
        const preparedWithClass = validEntries.map((entry) => {
          const matchedClass = entry.class_raw ? matchClassFromList(allClasses, entry.class_raw) : null;
          if (!matchedClass) allClassesResolved = false;
          const parsedRoll = entry.roll_raw !== undefined && entry.roll_raw !== null && String(entry.roll_raw).trim() !== ''
            ? parseBanglaNumber(entry.roll_raw)
            : NaN;
          return {
            name: entry.name,
            name_en: entry.name_en,
            class_id: matchedClass?.id || null,
            class_name: matchedClass?.class_name || entry.class_raw || '',
            class_resolved: Boolean(matchedClass),
            roll: Number.isFinite(parsedRoll) ? parsedRoll : null,
            guardian_name: entry.guardian_name,
            mother_name: entry.mother_name,
            guardian_phone: entry.guardian_phone,
            address: entry.address,
            date_of_birth: entry.date_of_birth,
            blood_group: entry.blood_group,
            gender: entry.gender,
            admission_number: entry.admission_number
          };
        });

        const allocatedRegNumbers = await allocateAutoRegNumbers(
          supabase,
          instituteId,
          preparedWithClass.map((p) => ({ class_id: p.class_id, admission_number: p.admission_number })),
          liveConfig,
          allClasses
        );

        const preparedRows = preparedWithClass.map((row, idx) => ({
          ...row,
          admission_number: row.admission_number || allocatedRegNumbers[idx] || null,
          registration_number: row.admission_number || allocatedRegNumbers[idx] || null
        }));

        // 1 to 3 students AND no image AND every class resolved cleanly -> 1-shot direct insert!
        if (preparedRows.length <= 3 && !context?.hasImage && allClassesResolved) {
          const inserted = await insertStudentsBatch(supabase, instituteId, preparedRows, activeYear.id);
          const directReply =
            inserted.length === 1
              ? `✅ ${inserted[0].student_name}-কে (${preparedRows[0].class_name}) সফলভাবে ভর্তি করা হয়েছে।`
              : `✅ ${inserted.length} জন শিক্ষার্থীকে সফলভাবে ভর্তি করা হয়েছে।`;
          return {
            success: true,
            data_changed: true,
            inserted_count: inserted.length,
            direct_reply: directReply,
            message: directReply,
            ui_autopilot: {
              target_view: 'students',
              action_label: 'নতুন শিক্ষার্থী ভর্তি হয়েছে'
            }
          };
        }

        // Otherwise -> interactive editable admission preview card
        return {
          success: true,
          ui_card: {
            card_type: 'admission_preview',
            available_classes: allClasses.map((c) => ({ id: c.id, class_name: c.class_name })),
            remaining_quota: Number.isFinite(limitCheck.remainingQuota) ? limitCheck.remainingQuota : null,
            student_limit: limitCheck.limit || null,
            rows: preparedRows
          },
          direct_reply: 'শিক্ষার্থীদের ভর্তির তথ্য প্রস্তুত করা হয়েছে। নিচে যাচাই করে \'ভর্তি নিশ্চিত করুন\' বাটনে চাপুন।'
        };
      }

      case 'update_student': {
        const studentQuery = String(args.student_id || args.query || args.name || '').trim();
        const found = await searchStudentsFlexible(supabase, instituteId, studentQuery);

        if (found.length === 0) {
          return { error: `'${studentQuery}' চিহ্নিত শিক্ষার্থী পাওয়া যায়নি।` };
        }
        const targetStudent = found[0];
        const studentId = targetStudent.id;

        const updatePayload: any = {};
        if (args.name) updatePayload.student_name = args.name;
        if (args.roll !== undefined) {
          const parsedRoll = parseBanglaNumber(args.roll);
          if (Number.isFinite(parsedRoll)) updatePayload.roll = parsedRoll;
        }
        if (args.section) updatePayload.section = args.section;
        if (args.guardian_name) updatePayload.guardian_name = args.guardian_name;
        if (args.guardian_phone) updatePayload.guardian_phone = args.guardian_phone;
        if (args.address) updatePayload.address = args.address;
        if (args.status) updatePayload.is_active = args.status === 'active';
        if (args.class) {
          const classId = await resolveClassId(supabase, instituteId, args.class);
          if (classId) updatePayload.class_id = classId;
        }

        const { data, error } = await supabase
          .from('students')
          .update(updatePayload)
          .eq('institution_id', instituteId)
          .eq('id', studentId)
          .select('id, student_name, roll')
          .single();

        if (error) throw new Error(error.message);
        const directReply = `✅ ${data.student_name}-এর তথ্য আপডেট করা হয়েছে।`;
        return {
          success: true,
          data_changed: true,
          direct_reply: directReply,
          student_id: data.id,
          name: data.student_name,
          message: directReply
        };
      }

      case 'delete_student': {
        const studentQuery = String(args.student_id || args.query || '').trim();
        const found = await searchStudentsFlexible(supabase, instituteId, studentQuery);

        if (found.length === 0) {
          return { error: `'${studentQuery}' চিহ্নিত শিক্ষার্থী পাওয়া যায়নি।` };
        }
        const targetStudent = found[0];
        const studentId = targetStudent.id;

        const { error } = await supabase
          .from('students')
          .delete()
          .eq('institution_id', instituteId)
          .eq('id', studentId);

        if (error) throw new Error(error.message);
        return {
          success: true,
          data_changed: true,
          direct_reply: `✅ ${targetStudent.student_name}-এর রেকর্ড ডিলিট করা হয়েছে।`,
          message: 'শিক্ষার্থীর রেকর্ড সফলভাবে ডিলিট করা হয়েছে'
        };
      }

      // -------------------------------------------------------------
      // 2. FEES & ACCOUNTS
      // -------------------------------------------------------------
      case 'record_fee_payment': {
        const amount = parseBanglaNumber(args.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
          return { error: 'সঠিক টাকার পরিমাণ উল্লেখ করুন।' };
        }
        const receiptNo = `R-${Math.floor(1000 + Math.random() * 9000)}`;
        const todayStr = getDhakaTodayDate();
        const month = args.month || todayStr.slice(0, 7);
        const studentQuery = String(args.student_id || args.student_name || args.query || '').trim();

        const [found, activeYear] = await Promise.all([
          searchStudentsFlexible(supabase, instituteId, studentQuery),
          getActiveAcademicYear(supabase, instituteId)
        ]);
        if (found.length === 0) {
          return { error: `'${studentQuery}' নামে কোনো শিক্ষার্থী পাওয়া যায়নি` };
        }
        const student = found[0];

        const feeInsert: any = {
          institution_id: instituteId,
          student_id: student.id,
          class_id: student.class_id,
          amount_paid: amount,
          amount_due: 0,
          month: month,
          status: 'paid',
          paid_at: new Date().toISOString()
        };
        if (activeYear.id) feeInsert.academic_year_id = activeYear.id;

        let { error: feeErr } = await supabase.from('fees').insert(feeInsert);
        if (feeErr && (feeErr.message?.includes('academic_year_id') || feeErr.code === '42703')) {
          delete feeInsert.academic_year_id;
          const retry = await supabase.from('fees').insert(feeInsert);
          feeErr = retry.error;
        }
        if (feeErr) {
          console.warn('Fee table insert notice:', feeErr.message);
        }

        // Log payment into the real `ledger` table (matching Accounting.tsx schema)
        const feeHeadLabel = String(args.fee_head || 'মাসিক বেতন').trim();
        const classLabel = student.classes?.class_name || '';
        const ledgerPayload: any = {
          institution_id: instituteId,
          type: 'income',
          category: 'Student Fee',
          amount: amount,
          description: `${feeHeadLabel} - ${student.student_name} (${classLabel ? `${classLabel} | ` : ''}Roll: ${student.roll || '-'} | Month: ${month} | ${args.payment_method || 'cash'})`,
          transaction_date: todayStr
        };
        if (activeYear.id) ledgerPayload.academic_year_id = activeYear.id;

        const { error: ledgerErr } = await supabase.from('ledger').insert(ledgerPayload);
        if (ledgerErr && (ledgerErr.message?.includes('academic_year_id') || ledgerErr.code === '42703')) {
          delete ledgerPayload.academic_year_id;
          await supabase.from('ledger').insert(ledgerPayload);
        }

        const directReply = `✅ ${student.student_name}-এর ৳${amount} (${feeHeadLabel}) জমা হয়েছে।`;
        return {
          success: true,
          data_changed: true,
          direct_reply: directReply,
          receipt_no: receiptNo,
          student_name: student.student_name,
          amount_paid: amount,
          fee_head: feeHeadLabel,
          month: month,
          payment_method: args.payment_method || 'cash',
          message: directReply,
          ui_autopilot: {
            target_view: 'accounting',
            action_label: `ফি জমা: ${student.student_name} (${amount} ৳)`,
            click_target: 'ইতিহাস'
          }
        };
      }

      case 'get_fee_dues': {
        let q = supabase
          .from('fees')
          .select('id, student_id, amount_due, month, status, students(id, student_name, roll, classes(class_name))')
          .eq('institution_id', instituteId)
          .gt('amount_due', 0);

        if (args.student_id) {
          q = q.eq('student_id', args.student_id);
        }
        if (args.month) {
          q = q.eq('month', args.month);
        }
        if (args.class) {
          const classId = await resolveClassId(supabase, instituteId, args.class);
          if (classId) q = q.eq('class_id', classId);
        }

        const { data, error } = await q.limit(20);
        if (error) throw new Error(error.message);

        const dues = (data || []).map((d: any) => ({
          student_id: d.student_id,
          name: d.students?.student_name || 'N/A',
          roll: d.students?.roll || 'N/A',
          class: d.students?.classes?.class_name || 'N/A',
          amount_due: d.amount_due,
          month: d.month
        }));

        const totalDue = dues.reduce((sum, item) => sum + Number(item.amount_due || 0), 0);

        return {
          total_students_with_due: dues.length,
          total_due_amount: totalDue,
          dues
        };
      }

      case 'create_fee_head': {
        const amount = parseBanglaNumber(args.default_amount ?? args.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
          return { error: 'ফি-এর সঠিক টাকার পরিমাণ দিন (যেমন: ৫০০ বা ১০০০)।' };
        }

        const feeName = String(args.name || 'মাসিক বেতন').trim() || 'মাসিক বেতন';
        const rawClass = String(args.applicable_class || args.class || '').trim();
        const isAllClasses =
          !rawClass ||
          /^(all|সকল|সব|সকল\s*শ্রেণি|সকল\s*শ্রেণী|সকল\s*ক্লাস|সব\s*শ্রেণি|সব\s*শ্রেণী|সব\s*ক্লাস)$/i.test(rawClass);

        const [classInfo, activeYear] = await Promise.all([
          isAllClasses ? Promise.resolve(null) : resolveClassInfo(supabase, instituteId, rawClass),
          getActiveAcademicYear(supabase, instituteId)
        ]);

        if (!isAllClasses && !classInfo) {
          return { error: `শ্রেণি '${rawClass}' খুঁজে পাওয়া যায়নি। সঠিক শ্রেণির নাম বলুন অথবা সকল শ্রেণির জন্য বলুন।` };
        }

        const classId = classInfo?.id || null;
        const classLabel = classInfo?.class_name || 'সকল শ্রেণি';

        const payload: any = {
          institution_id: instituteId,
          class_id: classId,
          fee_name: feeName,
          amount: amount,
          start_date: activeYear.start_date || null,
          due_date: activeYear.end_date || null,
          created_at: new Date().toISOString()
        };
        if (activeYear.id) {
          payload.academic_year_id = activeYear.id;
        }

        let { data, error } = await supabase
          .from('fee_structures')
          .insert(payload)
          .select('id, fee_name, amount')
          .single();

        if (error && (error.message?.includes('academic_year_id') || error.message?.includes('foreign key') || error.code === '42703')) {
          delete payload.academic_year_id;
          const retry = await supabase
            .from('fee_structures')
            .insert(payload)
            .select('id, fee_name, amount')
            .single();
          data = retry.data;
          error = retry.error;
        }

        if (error) throw new Error(error.message);

        const directReply = `✅ ${data.fee_name} ৳${data.amount} সেট করা হয়েছে (${classLabel})।`;
        return {
          success: true,
          data_changed: true,
          direct_reply: directReply,
          fee_head_id: data.id,
          name: data.fee_name,
          amount: data.amount,
          class_name: classLabel,
          message: directReply,
          ui_autopilot: {
            target_view: 'accounting',
            action_label: 'ফি সেটিংস আপডেট হয়েছে',
            click_target: 'ফি সেটিংস'
          }
        };
      }

      case 'get_fee_collection_report': {
        const todayStr = getDhakaTodayDate();
        const fromDate = String(args.from_date || todayStr).trim().slice(0, 10);
        const toDate = String(args.to_date || fromDate).trim().slice(0, 10);
        const fromIso = `${fromDate}T00:00:00+06:00`;
        const toIso = `${toDate}T23:59:59+06:00`;

        let feesQuery = supabase
          .from('fees')
          .select('amount_paid, paid_at, class_id')
          .eq('institution_id', instituteId)
          .gte('paid_at', fromIso)
          .lte('paid_at', toIso);

        if (args.class) {
          const classId = await resolveClassId(supabase, instituteId, args.class);
          if (classId) feesQuery = feesQuery.eq('class_id', classId);
        }

        const ledgerQuery = supabase
          .from('ledger')
          .select('amount, transaction_date, category')
          .eq('institution_id', instituteId)
          .eq('type', 'income')
          .eq('category', 'Student Fee')
          .gte('transaction_date', fromDate)
          .lte('transaction_date', toDate);

        const [feesRes, ledgerRes] = await Promise.all([feesQuery, ledgerQuery]);

        let feesTotal = 0;
        let feesCount = 0;
        (feesRes.data || []).forEach((row: any) => {
          const paid = Number(row.amount_paid || 0);
          if (paid > 0) {
            feesTotal += paid;
            feesCount++;
          }
        });

        let ledgerTotal = 0;
        let ledgerCount = 0;
        if (!args.class) {
          (ledgerRes.data || []).forEach((row: any) => {
            const amt = Number(row.amount || 0);
            if (amt > 0) {
              ledgerTotal += amt;
              ledgerCount++;
            }
          });
        }

        const useLedger = !args.class && ledgerTotal >= feesTotal && ledgerCount > 0;
        const totalCollected = useLedger ? ledgerTotal : feesTotal;
        const paymentCount = useLedger ? ledgerCount : feesCount;
        const dateRangeLabel = fromDate === toDate
          ? (fromDate === todayStr ? 'আজ' : fromDate)
          : `${fromDate} থেকে ${toDate} পর্যন্ত`;

        const directReply =
          paymentCount > 0
            ? `${dateRangeLabel} মোট ফি আদায় হয়েছে ৳${totalCollected} (${paymentCount}টি পেমেন্ট)।`
            : `${dateRangeLabel} কোনো ফি আদায় রেকর্ড পাওয়া যায়নি।`;

        return {
          from_date: fromDate,
          to_date: toDate,
          total_collected: totalCollected,
          total_payments: paymentCount,
          currency: 'BDT',
          direct_reply: directReply
        };
      }

      case 'add_ledger_entry': {
        const rawType = String(args.type || '').trim().toLowerCase();
        const txType: 'income' | 'expense' | null =
          rawType === 'income' || /আয়|আয়|দান|অনুদান|জমা|income/.test(rawType)
            ? 'income'
            : rawType === 'expense' || /ব্যয়|ব্যয়|খরচ|বিল|বেতন|expense/.test(rawType)
              ? 'expense'
              : null;

        if (!txType) {
          return { error: "লেনদেনের ধরন 'income' (আয়) বা 'expense' (ব্যয়) উল্লেখ করুন।" };
        }

        const amount = parseBanglaNumber(args.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
          return { error: 'সঠিক টাকার পরিমাণ উল্লেখ করুন।' };
        }

        const category = String(
          args.category || (txType === 'income' ? 'অন্যান্য আয়' : 'অন্যান্য ব্যয়')
        ).trim();
        const description = String(args.description || category).trim();
        const txDate = String(args.date || getDhakaTodayDate()).trim().slice(0, 10);

        const activeYear = await getActiveAcademicYear(supabase, instituteId);
        const ledgerPayload: any = {
          institution_id: instituteId,
          type: txType,
          category,
          amount,
          description,
          transaction_date: txDate
        };
        if (activeYear.id) {
          ledgerPayload.academic_year_id = activeYear.id;
        }

        let { data, error } = await supabase
          .from('ledger')
          .insert(ledgerPayload)
          .select('id, type, category, amount, transaction_date')
          .single();

        if (error && (error.message?.includes('academic_year_id') || error.message?.includes('foreign key') || error.code === '42703')) {
          delete ledgerPayload.academic_year_id;
          const retry = await supabase
            .from('ledger')
            .insert(ledgerPayload)
            .select('id, type, category, amount, transaction_date')
            .single();
          data = retry.data;
          error = retry.error;
        }

        if (error) throw new Error(error.message);

        const typeBn = txType === 'income' ? 'আয়' : 'ব্যয়';
        const directReply = `✅ ${amount} টাকা ${typeBn} (${category}) হিসাবভুক্ত হয়েছে।`;
        return {
          success: true,
          data_changed: true,
          direct_reply: directReply,
          ledger_id: data.id,
          type: txType,
          category,
          amount,
          date: txDate,
          message: directReply,
          ui_autopilot: {
            target_view: 'accounting',
            action_label: 'লেনদেন হিসাবভুক্ত হয়েছে',
            click_target: 'ইতিহাস'
          }
        };
      }

      case 'get_ledger_summary': {
        const rawFilterType = String(args.type || 'all').trim().toLowerCase();
        let q = supabase
          .from('ledger')
          .select('type, amount, category, transaction_date')
          .eq('institution_id', instituteId);

        if (args.from_date) {
          q = q.gte('transaction_date', String(args.from_date).trim().slice(0, 10));
        }
        if (args.to_date) {
          q = q.lte('transaction_date', String(args.to_date).trim().slice(0, 10));
        }
        if (rawFilterType === 'income' || rawFilterType === 'expense') {
          q = q.eq('type', rawFilterType);
        }

        const { data, error } = await q.limit(2000);
        if (error) throw new Error(error.message);

        let totalIncome = 0;
        let totalExpense = 0;
        const rows = data || [];
        for (const r of rows) {
          const amt = Number(r.amount || 0);
          if (!Number.isFinite(amt)) continue;
          if (r.type === 'income') totalIncome += amt;
          else if (r.type === 'expense') totalExpense += amt;
        }
        const netBalance = totalIncome - totalExpense;

        let directReply = '';
        if (rawFilterType === 'income') {
          directReply = `মোট আয় ৳${totalIncome} (${rows.length}টি এন্ট্রি)।`;
        } else if (rawFilterType === 'expense') {
          directReply = `মোট ব্যয় ৳${totalExpense} (${rows.length}টি এন্ট্রি)।`;
        } else {
          directReply = `মোট আয় ৳${totalIncome}, মোট ব্যয় ৳${totalExpense} এবং নিট ব্যালেন্স ৳${netBalance} (${rows.length}টি লেনদেন)।`;
        }

        return {
          total_income: totalIncome,
          total_expense: totalExpense,
          net_balance: netBalance,
          transaction_count: rows.length,
          currency: 'BDT',
          direct_reply: directReply
        };
      }

      // -------------------------------------------------------------
      // 3. ATTENDANCE
      // -------------------------------------------------------------
      case 'mark_attendance': {
        const classId = await resolveClassId(supabase, instituteId, args.class);
        if (!classId) {
          return { error: `শ্রেণী '${args.class}' খুঁজে পাওয়া যায়নি` };
        }

        const targetDate = args.date || new Date().toISOString().split('T')[0];
        const records = Array.isArray(args.records) ? args.records : [];

        const insertRows = records.map((r: any) => ({
          institution_id: instituteId,
          class_id: classId,
          student_id: r.student_id,
          status: r.status,
          date: targetDate,
          created_at: new Date().toISOString()
        }));

        if (insertRows.length > 0) {
          const { error } = await supabase
            .from('attendance')
            .upsert(insertRows, { onConflict: 'institution_id,student_id,date' });

          if (error) {
            // Fallback regular insert if upsert index is different
            await supabase.from('attendance').insert(insertRows);
          }
        }

        const presentCount = records.filter((r: any) => r.status === 'present').length;
        const absentCount = records.filter((r: any) => r.status === 'absent').length;

        return {
          success: true,
          date: targetDate,
          total_marked: records.length,
          present_count: presentCount,
          absent_count: absentCount,
          message: `হাজিরা সফলভাবে সম্পন্ন হয়েছে ✅ (উপস্থিত: ${presentCount}, অনুপস্থিত: ${absentCount})`,
          ui_autopilot: {
            target_view: 'attendance',
            action_label: `হাজিরা সম্পন্ন (${args.class})`
          }
        };
      }

      case 'get_attendance_summary': {
        const classId = await resolveClassId(supabase, instituteId, args.class);
        if (!classId) {
          return { error: `শ্রেণী '${args.class}' খুঁজে পাওয়া যায়নি` };
        }

        const { data, error } = await supabase
          .from('attendance')
          .select('student_id, status, date, students(student_name, roll)')
          .eq('institution_id', instituteId)
          .eq('class_id', classId)
          .gte('date', args.from_date)
          .lte('date', args.to_date);

        if (error) throw new Error(error.message);

        let present = 0;
        let absent = 0;
        let late = 0;
        let leave = 0;

        (data || []).forEach((row: any) => {
          if (row.status === 'present') present++;
          else if (row.status === 'absent') absent++;
          else if (row.status === 'late') late++;
          else if (row.status === 'leave') leave++;
        });

        const totalRecords = present + absent + late + leave;
        const rate = totalRecords > 0 ? Math.round((present / totalRecords) * 100) : 0;

        return {
          class: args.class,
          from_date: args.from_date,
          to_date: args.to_date,
          total_entries: totalRecords,
          present_count: present,
          absent_count: absent,
          late_count: late,
          attendance_percentage: `${rate}%`
        };
      }

      // -------------------------------------------------------------
      // 4. EXAM & RESULT
      // -------------------------------------------------------------
      case 'create_exam': {
        const examName = (args.name || args.exam_name || '').trim();
        if (!examName) {
          return { error: 'পরীক্ষার নাম আবশ্যক' };
        }

        const activeYear = await getActiveAcademicYear(supabase, instituteId);
        const activeYearId = activeYear.id;
        const targetDate = args.start_date || getDhakaTodayDate();
        const subjects = Array.isArray(args.subjects) ? args.subjects : [];

        // Determine target classes
        let targetClasses: { id: string | null; name: string }[] = [];
        const rawClass = String(args.class || '').trim();
        const isAllClasses =
          !rawClass ||
          /^(all|সকল|সব|সকল\s*শ্রেণি|সকল\s*শ্রেণী|সকল\s*ক্লাস|সব\s*শ্রেণি|সব\s*শ্রেণী|সব\s*ক্লাস)$/i.test(rawClass);

        if (!isAllClasses) {
          const classInfo = await resolveClassInfo(supabase, instituteId, rawClass);
          if (!classInfo) {
            return { error: `শ্রেণি '${rawClass}' খুঁজে পাওয়া যায়নি।` };
          }
          targetClasses = [{ id: classInfo.id, name: classInfo.class_name }];
        } else {
          const { data: existingClasses } = await supabase
            .from('classes')
            .select('id, class_name')
            .eq('institution_id', instituteId)
            .order('sort_order', { ascending: true });

          if (existingClasses && existingClasses.length > 0) {
            targetClasses = existingClasses.map((c: any) => ({ id: c.id, name: c.class_name }));
          } else {
            targetClasses = [{ id: null, name: 'সকল শ্রেণি' }];
          }
        }

        const createdExams = [];

        for (const cls of targetClasses) {
          const examData: any = {
            institution_id: instituteId,
            class_id: cls.id,
            exam_name: examName,
            exam_date: targetDate,
            is_published: false,
            created_at: new Date().toISOString()
          };

          if (activeYearId) {
            examData.academic_year_id = activeYearId;
          }

          let { data: exam, error: examErr } = await supabase
            .from('exams')
            .insert(examData)
            .select('id, exam_name, class_id')
            .single();

          if (examErr && (examErr.message.includes('foreign key') || examErr.message.includes('academic_year_id') || examErr.code === '42703')) {
            delete examData.academic_year_id;
            const retry = await supabase.from('exams').insert(examData).select('id, exam_name, class_id').single();
            exam = retry.data;
            examErr = retry.error;
          }

          try {
            const befaqData: any = {
              institution_id: instituteId,
              marhala_id: cls.id,
              exam_name: examName,
              exam_date: targetDate,
              is_published: false,
              created_at: new Date().toISOString()
            };
            if (activeYearId) befaqData.academic_year_id = activeYearId;
            await supabase.from('befaq_exams').insert(befaqData);
          } catch {
            // ignore fallback
          }

          if (exam && exam.id) {
            createdExams.push({ id: exam.id, name: exam.exam_name, class: cls.name });

            if (subjects.length > 0) {
              const subjectRows = subjects.map((sub: any, index: number) => ({
                exam_id: exam.id,
                subject_name: typeof sub === 'string' ? sub.trim() : (sub.name || 'বিষয়'),
                full_marks: typeof sub === 'object' && sub.full_marks ? parseBanglaNumber(sub.full_marks) || 100 : 100,
                pass_marks: typeof sub === 'object' && sub.pass_marks ? parseBanglaNumber(sub.pass_marks) || 33 : 33,
                sort_order: index + 1
              }));
              await supabase.from('exam_subjects').insert(subjectRows);
            }
          }
        }

        const classLabel = isAllClasses ? 'সকল শ্রেণি' : targetClasses.map((t) => t.name).join(', ');
        const directReply = `✅ ${examName} তৈরি করা হয়েছে (${classLabel}, তারিখ: ${targetDate})।`;

        return {
          success: true,
          data_changed: true,
          direct_reply: directReply,
          exams_created: createdExams.length,
          name: examName,
          date: targetDate,
          classes: classLabel,
          subjects_count: subjects.length,
          message: directReply,
          ui_autopilot: {
            target_view: 'exams',
            action_label: 'পরীক্ষা তালিকা খুলছি'
          }
        };
      }

      case 'list_exams': {
        let query = supabase
          .from('exams')
          .select('id, exam_name, exam_date, is_published, classes(id, class_name)')
          .eq('institution_id', instituteId);

        if (args.class) {
          const classId = await resolveClassId(supabase, instituteId, args.class);
          if (classId) {
            query = query.eq('class_id', classId);
          }
        }

        const { data: exams, error } = await query.order('created_at', { ascending: false }).limit(20);

        if (error) throw new Error(error.message);

        return {
          total: (exams || []).length,
          exams: (exams || []).map((e: any) => ({
            id: e.id,
            name: e.exam_name,
            date: e.exam_date,
            class: e.classes?.class_name || 'সকল ক্লাস',
            is_published: !!e.is_published
          }))
        };
      }

      case 'bulk_record_marks':
      case 'record_marks': {
        const normalizeRollKey = (raw: unknown): string => {
          const s = String(raw ?? '').trim();
          if (!s) return '';
          const ascii = s.replace(/[০-৯]/g, (ch) => String('০১২৩৪৫৬৭৮৯'.indexOf(ch)));
          const parsed = parseInt(ascii, 10);
          return Number.isFinite(parsed) ? String(parsed) : ascii.toLowerCase();
        };

        const rawEntries = Array.isArray(args.entries)
          ? args.entries
          : Array.isArray(args.records)
          ? args.records
          : [];

        if (rawEntries.length === 0) {
          return { error: 'সংরক্ষণের জন্য কোনো শিক্ষার্থীর নম্বর পাওয়া যায়নি।' };
        }

        const subjectName = String(args.subject || '').trim();
        if (!subjectName) {
          return { error: 'বিষয়ের নাম উল্লেখ করা আবশ্যক।' };
        }

        const resolvedClassId = args.class
          ? await resolveClassId(supabase, instituteId, String(args.class))
          : null;

        // Resolve exam strictly scoped to current instituteId
        let targetExam: { id: string; exam_name: string; class_id: string | null } | null = null;
        if (args.exam_id) {
          const { data: byId } = await supabase
            .from('exams')
            .select('id, exam_name, class_id')
            .eq('institution_id', instituteId)
            .eq('id', String(args.exam_id).trim())
            .maybeSingle();
          if (byId) targetExam = byId;
        }

        if (!targetExam) {
          let examQuery = supabase
            .from('exams')
            .select('id, exam_name, class_id')
            .eq('institution_id', instituteId)
            .order('created_at', { ascending: false });

          if (resolvedClassId) {
            examQuery = examQuery.eq('class_id', resolvedClassId);
          }
          if (args.exam_name) {
            examQuery = examQuery.ilike('exam_name', `%${String(args.exam_name).trim()}%`);
          }

          const { data: matchedExams } = await examQuery.limit(5);
          if (matchedExams && matchedExams.length > 0) {
            targetExam = matchedExams[0];
          } else if (args.exam_name && resolvedClassId) {
            // Retry without class filter in case exam is shared across classes
            const { data: fallbackExams } = await supabase
              .from('exams')
              .select('id, exam_name, class_id')
              .eq('institution_id', instituteId)
              .ilike('exam_name', `%${String(args.exam_name).trim()}%`)
              .order('created_at', { ascending: false })
              .limit(1);
            if (fallbackExams && fallbackExams.length > 0) {
              targetExam = fallbackExams[0];
            }
          }
        }

        if (!targetExam) {
          return {
            error: `পরীক্ষা '${args.exam_name || args.exam_id || ''}' খুঁজে পাওয়া যায়নি। আগে পরীক্ষার নাম ও শ্রেণি নিশ্চিত করুন।`
          };
        }

        // Resolve subject for this exam
        const { data: examSubjects } = await supabase
          .from('exam_subjects')
          .select('id, subject_name')
          .eq('exam_id', targetExam.id);

        const subjectLower = subjectName.toLowerCase();
        const subjectRow =
          (examSubjects || []).find((s: any) => String(s.subject_name || '').trim().toLowerCase() === subjectLower) ||
          (examSubjects || []).find((s: any) => String(s.subject_name || '').toLowerCase().includes(subjectLower));

        if (!subjectRow?.id) {
          const available = (examSubjects || []).map((s: any) => s.subject_name).filter(Boolean).join(', ');
          return {
            error: `'${targetExam.exam_name}' পরীক্ষায় '${subjectName}' বিষয়টি পাওয়া যায়নি।${available ? ` বিদ্যমান বিষয়সমূহ: ${available}` : ''}`
          };
        }

        // Resolve roll numbers -> student_id strictly within instituteId (+ classId)
        const effectiveClassId = resolvedClassId || targetExam.class_id;
        const needsRollLookup = rawEntries.some((r: any) => !r.student_id && r.roll !== undefined && r.roll !== null);
        const studentByRoll = new Map<string, { id: string; student_name: string; roll: any }>();

        if (needsRollLookup) {
          let stdQuery = supabase
            .from('students')
            .select('id, student_name, roll')
            .eq('institution_id', instituteId);
          if (effectiveClassId) {
            stdQuery = stdQuery.eq('class_id', effectiveClassId);
          }
          const { data: classStudents } = await stdQuery.limit(1000);
          (classStudents || []).forEach((st: any) => {
            const key = normalizeRollKey(st.roll);
            if (key && !studentByRoll.has(key)) {
              studentByRoll.set(key, st);
            }
          });
        }

        const markRows: Array<{ exam_id: string; subject_id: string; student_id: string; marks_obtained: number }> = [];
        const savedSummary: Array<{ roll: string; name?: string; marks_obtained: number }> = [];
        const unmatchedRolls: string[] = [];

        for (const r of rawEntries) {
          let studentId = r.student_id ? String(r.student_id).trim() : '';
          let matchedName: string | undefined;
          const rollLabel = r.roll !== undefined && r.roll !== null ? String(r.roll) : '';

          if (!studentId && rollLabel) {
            const st = studentByRoll.get(normalizeRollKey(rollLabel));
            if (st) {
              studentId = st.id;
              matchedName = st.student_name;
            } else {
              unmatchedRolls.push(rollLabel);
              continue;
            }
          }

          if (!studentId) continue;

          const obtained = Number(r.marks_obtained);
          if (!Number.isFinite(obtained) || obtained < 0) continue;

          markRows.push({
            exam_id: targetExam.id,
            subject_id: subjectRow.id,
            student_id: studentId,
            marks_obtained: obtained
          });
          savedSummary.push({
            roll: rollLabel || studentId.slice(0, 6),
            name: matchedName,
            marks_obtained: obtained
          });
        }

        if (markRows.length === 0) {
          return {
            error: unmatchedRolls.length > 0
              ? `রোল নম্বর (${unmatchedRolls.join(', ')}) এই শ্রেণিতে খুঁজে পাওয়া যায়নি।`
              : 'কোনো সঠিক শিক্ষার্থীর নম্বর পাওয়া যায়নি।'
          };
        }

        const { error: upsertErr } = await supabase
          .from('exam_marks')
          .upsert(markRows, { onConflict: 'exam_id,subject_id,student_id' });
        if (upsertErr) throw new Error(upsertErr.message);

        return {
          success: true,
          exam_name: targetExam.exam_name,
          subject: subjectRow.subject_name,
          records_saved: markRows.length,
          saved_entries: savedSummary,
          unmatched_rolls: unmatchedRolls,
          message: `${targetExam.exam_name} - ${subjectRow.subject_name} বিষয়ের ${markRows.length} জন শিক্ষার্থীর নম্বর সংরক্ষিত হয়েছে ✅${unmatchedRolls.length > 0 ? ` (পাওয়া যায়নি রোল: ${unmatchedRolls.join(', ')})` : ''}`,
          ui_autopilot: {
            target_view: 'results',
            action_label: `নম্বর সংরক্ষণ: ${subjectRow.subject_name} (${markRows.length} জন)`
          }
        };
      }

      case 'prepare_marks_preview': {
        const rawEntries = Array.isArray(args.entries) ? args.entries : [];
        if (rawEntries.length === 0) {
          return { error: 'ছবি বা বার্তা থেকে কোনো শিক্ষার্থীর নম্বর পাওয়া যায়নি।' };
        }

        const classQuery = String(args.class_name || args.class || '').trim();
        const subjectQuery = String(args.subject_name || args.subject || '').trim();
        if (!subjectQuery) {
          return { error: 'বিষয়ের নাম শনাক্ত করা যায়নি। অনুগ্রহ করে বিষয়ের নাম উল্লেখ করুন।' };
        }

        const { data: allClasses } = await supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', instituteId)
          .order('sort_order', { ascending: true });

        const classInfo = matchClassFromList(allClasses || [], classQuery);
        if (!classInfo) {
          const availableNames = (allClasses || []).map((c: any) => c.class_name).filter(Boolean).join(', ');
          return {
            error: `শ্রেণি '${classQuery}' খুঁজে পাওয়া যায়নি।${availableNames ? ` বিদ্যমান শ্রেণিসমূহ: ${availableNames}` : ''}`
          };
        }

        const [studentsRes, examsRes, activeYear] = await Promise.all([
          supabase
            .from('students')
            .select('id, student_name, name_en, roll, admission_number')
            .eq('institution_id', instituteId)
            .eq('class_id', classInfo.id)
            .neq('is_active', false)
            .order('roll', { ascending: true })
            .limit(1000),
          supabase
            .from('exams')
            .select('id, exam_name, class_id, exam_date, created_at')
            .eq('institution_id', instituteId)
            .eq('class_id', classInfo.id)
            .order('created_at', { ascending: false })
            .limit(25),
          getActiveAcademicYear(supabase, instituteId)
        ]);

        const classStudents: any[] = Array.isArray(studentsRes?.data) ? studentsRes.data : [];
        const classExams: any[] = Array.isArray(examsRes?.data) ? examsRes.data : [];

        const requestedExamName = String(args.exam_name || '').trim();
        let targetExam: { id: string; exam_name: string } | null = null;

        if (requestedExamName) {
          const targetNorm = normalizeExamText(requestedExamName);
          targetExam =
            classExams.find((e) => normalizeExamText(e.exam_name) === targetNorm) ||
            classExams.find((e) => {
              const eNorm = normalizeExamText(e.exam_name);
              return eNorm && targetNorm && (eNorm.includes(targetNorm) || targetNorm.includes(eNorm));
            }) ||
            null;
        } else if (classExams.length > 0) {
          targetExam = classExams[0];
        }

        // Auto-create exam if none matches
        if (!targetExam) {
          const examNameToCreate = requestedExamName || '১ম সাময়িক পরীক্ষা';
          const examPayload: Record<string, any> = {
            institution_id: instituteId,
            class_id: classInfo.id,
            exam_name: examNameToCreate,
            exam_date: getDhakaTodayDate(),
            is_published: false,
            created_at: new Date().toISOString()
          };
          if (activeYear.id) examPayload.academic_year_id = activeYear.id;

          let { data: createdExam, error: createExamErr } = await supabase
            .from('exams')
            .insert(examPayload)
            .select('id, exam_name')
            .single();

          if (createExamErr && (createExamErr.message?.includes('academic_year_id') || createExamErr.message?.includes('foreign key') || createExamErr.code === '42703')) {
            delete examPayload.academic_year_id;
            const retry = await supabase.from('exams').insert(examPayload).select('id, exam_name').single();
            createdExam = retry.data;
            createExamErr = retry.error;
          }
          if (createExamErr || !createdExam) {
            throw new Error(createExamErr?.message || 'পরীক্ষা তৈরি করা যায়নি।');
          }
          targetExam = createdExam;
        }

        // Find or auto-create subject
        const { data: examSubjects } = await supabase
          .from('exam_subjects')
          .select('id, subject_name, full_marks, pass_marks')
          .eq('exam_id', targetExam.id);

        const targetSubNorm = normalizeSubjectText(subjectQuery);
        let subjectRow: { id: string; subject_name: string; full_marks?: number | null } | null =
          (examSubjects || []).find((s: any) => normalizeSubjectText(s.subject_name) === targetSubNorm) ||
          (examSubjects || []).find((s: any) => {
            const sNorm = normalizeSubjectText(s.subject_name);
            return sNorm && targetSubNorm && (sNorm.includes(targetSubNorm) || targetSubNorm.includes(sNorm));
          }) ||
          null;

        const parsedFullMarks = parseBanglaNumber(args.full_marks);
        const fullMarksVal = Number.isFinite(parsedFullMarks) && parsedFullMarks > 0 ? parsedFullMarks : 100;

        if (!subjectRow) {
          const { data: createdSub, error: createSubErr } = await supabase
            .from('exam_subjects')
            .insert({
              exam_id: targetExam.id,
              subject_name: subjectQuery,
              full_marks: fullMarksVal,
              pass_marks: 33,
              sort_order: (examSubjects?.length || 0) + 1
            })
            .select('id, subject_name, full_marks')
            .single();
          if (createSubErr || !createdSub) {
            throw new Error(createSubErr?.message || 'বিষয় তৈরি করা যায়নি।');
          }
          subjectRow = createdSub;
        }

        // Build lookup indexes for matching OCR rows to real students
        const byRoll = new Map<string, any>();
        for (const st of classStudents) {
          const rKey = normalizeRollKey(st.roll);
          if (rKey && !byRoll.has(rKey)) byRoll.set(rKey, st);
        }

        const normalizeNameForMatch = (v: unknown) =>
          String(v || '')
            .replace(/\u09AF\u09BC/g, 'য়')
            .replace(/[-_.,/()]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();

        const previewRows = rawEntries.map((entry: any) => {
          const rawRoll = entry?.roll !== undefined && entry?.roll !== null ? String(entry.roll).trim() : '';
          const ocrName = String(entry?.student_name || '').trim();
          const parsedMarks = parseBanglaNumber(entry?.marks);
          const marksObtained = Number.isFinite(parsedMarks) && parsedMarks >= 0 ? parsedMarks : 0;
          const parsedCq = entry?.cq_marks !== undefined && entry?.cq_marks !== null && entry?.cq_marks !== '' ? parseBanglaNumber(entry.cq_marks) : NaN;
          const parsedMcq = entry?.mcq_marks !== undefined && entry?.mcq_marks !== null && entry?.mcq_marks !== '' ? parseBanglaNumber(entry.mcq_marks) : NaN;
          const cqMarks = Number.isFinite(parsedCq) ? parsedCq : null;
          const mcqMarks = Number.isFinite(parsedMcq) ? parsedMcq : null;

          let matchedStudent: any = null;
          if (rawRoll) {
            matchedStudent = byRoll.get(normalizeRollKey(rawRoll)) || null;
          }

          if (!matchedStudent && ocrName) {
            const targetName = normalizeNameForMatch(ocrName);
            const targetWords = targetName.split(' ').filter((w) => w.length >= 2);
            let bestScore = 0;
            for (const st of classStudents) {
              const sBn = normalizeNameForMatch(st.student_name);
              const sEn = normalizeNameForMatch(st.name_en);
              let score = 0;
              if (sBn === targetName || (sEn && sEn === targetName)) score = 100;
              else if (sBn.includes(targetName) || targetName.includes(sBn) || (sEn && (sEn.includes(targetName) || targetName.includes(sEn)))) score = 70;
              else {
                for (const w of targetWords) {
                  if (sBn.includes(w) || (sEn && sEn.includes(w))) score += 25;
                }
              }
              if (score > bestScore && score >= 25) {
                bestScore = score;
                matchedStudent = st;
              }
            }
          }

          return {
            student_id: matchedStudent?.id || null,
            roll: matchedStudent?.roll !== undefined && matchedStudent?.roll !== null ? String(matchedStudent.roll) : rawRoll,
            student_name: matchedStudent?.student_name || ocrName || '',
            matched: Boolean(matchedStudent),
            ocr_name: ocrName,
            marks_obtained: marksObtained,
            cq_marks: cqMarks,
            mcq_marks: mcqMarks,
            uncertain: Boolean(entry?.uncertain)
          };
        });

        return {
          success: true,
          ui_card: {
            card_type: 'marks_preview',
            exam_id: targetExam.id,
            exam_name: targetExam.exam_name,
            subject_id: subjectRow.id,
            subject_name: subjectRow.subject_name,
            class_id: classInfo.id,
            class_name: classInfo.class_name,
            full_marks: subjectRow.full_marks ?? fullMarksVal,
            rows: previewRows,
            available_students: classStudents.map((st) => ({
              id: st.id,
              roll: st.roll !== undefined && st.roll !== null ? String(st.roll) : '',
              student_name: st.student_name
            }))
          },
          direct_reply: 'খাতা থেকে নম্বরগুলো রিড করা হয়েছে। নিচে মিলিয়ে \'সব নম্বর সেভ করুন\' বাটনে চাপুন।'
        };
      }

      case 'get_merit_list': {
        const { data: marks, error } = await supabase
          .from('exam_marks')
          .select('student_id, marks_obtained, students(student_name, roll, classes(class_name))')
          .eq('exam_id', args.exam_id);

        if (error) throw new Error(error.message);

        // Aggregate by student
        const studentTotals: Record<string, { name: string; roll: any; total: number }> = {};
        (marks || []).forEach((m: any) => {
          if (!studentTotals[m.student_id]) {
            studentTotals[m.student_id] = {
              name: m.students?.student_name || 'N/A',
              roll: m.students?.roll || 'N/A',
              total: 0
            };
          }
          studentTotals[m.student_id].total += Number(m.marks_obtained || 0);
        });

        const sorted = Object.entries(studentTotals)
          .map(([id, info]) => ({ student_id: id, ...info }))
          .sort((a, b) => b.total - a.total);

        const limit = args.top_n ? Number(args.top_n) : 10;
        const meritList = sorted.slice(0, limit).map((s, idx) => ({
          rank: idx + 1,
          name: s.name,
          roll: s.roll,
          total_marks: s.total
        }));

        return {
          exam_id: args.exam_id,
          total_ranked_students: sorted.length,
          merit_list: meritList
        };
      }

      case 'publish_result': {
        const { error } = await supabase
          .from('exams')
          .update({ is_published: true })
          .eq('institution_id', instituteId)
          .eq('id', args.exam_id);

        if (error) throw new Error(error.message);
        return {
          success: true,
          exam_id: args.exam_id,
          message: 'পরীক্ষার রেজাল্ট সফলভাবে পাবলিশ করা হয়েছে ✅ অভিভাবক ও ছাত্ররা এখন রেজাল্ট দেখতে পারবে।'
        };
      }

      // -------------------------------------------------------------
      // 5. NOTICES
      // -------------------------------------------------------------
      case 'create_notice': {
        const bodyText = String(args.body || args.message || args.title || '').trim();
        if (!bodyText) {
          return { error: 'নোটিশের বার্তা আবশ্যক।' };
        }
        const rawTitle = String(args.title || '').trim();
        const derivedTitle =
          rawTitle ||
          (bodyText.length > 48 ? `${bodyText.slice(0, 48).trim()}...` : bodyText);
        const publishNow = args.publish_now !== false;

        const { data, error } = await supabase
          .from('messages')
          .insert({
            institution_id: instituteId,
            class_name: publishNow ? 'APP_NOTICE' : 'APP_NOTICE_DRAFT',
            title: derivedTitle,
            message: bodyText,
            sender_name: 'Admin AI Agent',
            created_at: new Date().toISOString()
          })
          .select('id, title')
          .single();

        if (error) throw new Error(error.message);
        const directReply = publishNow
          ? `✅ নোটিশ '${data.title}' প্রকাশ করা হয়েছে।`
          : `✅ নোটিশ '${data.title}' ড্রাফট হিসেবে সংরক্ষণ করা হয়েছে।`;
        return {
          success: true,
          data_changed: true,
          direct_reply: directReply,
          notice_id: data.id,
          title: data.title,
          status: publishNow ? 'published' : 'draft',
          message: directReply,
          ui_autopilot: {
            target_view: 'notices',
            action_label: `নোটিশ: ${data.title}`
          }
        };
      }

      case 'update_notice': {
        const updatePayload: any = {};
        if (args.title) updatePayload.title = args.title;
        if (args.body) updatePayload.message = args.body;

        const { data, error } = await supabase
          .from('messages')
          .update(updatePayload)
          .eq('institution_id', instituteId)
          .eq('id', args.notice_id)
          .select('id, title')
          .single();

        if (error) throw new Error(error.message);
        return {
          success: true,
          notice_id: data.id,
          message: 'নোটিশ সফলভাবে এডিট করা হয়েছে'
        };
      }

      case 'delete_notice': {
        const { error } = await supabase
          .from('messages')
          .delete()
          .eq('institution_id', instituteId)
          .eq('id', args.notice_id);

        if (error) throw new Error(error.message);
        return {
          success: true,
          message: 'নোটিশটি সফলভাবে ডিলিট করা হয়েছে'
        };
      }

      case 'list_notices': {
        const limit = args.limit ? Number(args.limit) : 10;
        const { data, error } = await supabase
          .from('messages')
          .select('id, title, message, class_name, created_at')
          .eq('institution_id', instituteId)
          .ilike('class_name', 'APP_%')
          .order('created_at', { ascending: false })
          .limit(limit);

        if (error) throw new Error(error.message);

        const notices = (data || []).map((m: any) => ({
          notice_id: m.id,
          title: m.title,
          body: m.message,
          type: m.class_name,
          date: m.created_at ? new Date(m.created_at).toLocaleDateString('bn-BD') : ''
        }));

        return {
          count: notices.length,
          notices
        };
      }

      // -------------------------------------------------------------
      // 6. STAFF
      // -------------------------------------------------------------
      case 'list_staff': {
        let q = supabase
          .from('teachers')
          .select('id, teacher_name, designation, mobile, status, is_active, basic_salary')
          .eq('institution_id', instituteId);

        if (args.status) {
          q = q.eq('status', args.status);
        }

        const { data, error } = await q.limit(20);
        if (error) throw new Error(error.message);

        const staffList = (data || []).map((t: any) => ({
          staff_id: t.id,
          name: t.teacher_name,
          role: t.designation || 'Teacher',
          phone: t.mobile || 'N/A',
          salary: t.basic_salary || 0,
          status: t.is_active === false ? 'inactive' : 'active'
        }));

        return {
          count: staffList.length,
          staff: staffList
        };
      }

      case 'create_staff': {
        const { data, error } = await supabase
          .from('teachers')
          .insert({
            institution_id: instituteId,
            teacher_name: args.name.trim(),
            designation: args.role || 'Teacher',
            mobile: args.phone || null,
            basic_salary: args.salary ? Number(args.salary) : 0,
            status: 'active',
            is_active: true,
            created_at: new Date().toISOString()
          })
          .select('id, teacher_name, designation')
          .single();

        if (error) throw new Error(error.message);
        return {
          success: true,
          staff_id: data.id,
          name: data.teacher_name,
          role: data.designation,
          message: 'স্টাফ/শিক্ষক সফলভাবে যোগ করা হয়েছে ✅'
        };
      }

      case 'update_staff': {
        const updatePayload: any = {};
        if (args.name) updatePayload.teacher_name = args.name;
        if (args.role) updatePayload.designation = args.role;
        if (args.phone) updatePayload.mobile = args.phone;
        if (args.salary !== undefined) updatePayload.basic_salary = Number(args.salary);
        if (args.status) {
          updatePayload.status = args.status;
          updatePayload.is_active = args.status === 'active';
        }

        const { data, error } = await supabase
          .from('teachers')
          .update(updatePayload)
          .eq('institution_id', instituteId)
          .eq('id', args.staff_id)
          .select('id, teacher_name')
          .single();

        if (error) throw new Error(error.message);
        return {
          success: true,
          staff_id: data.id,
          name: data.teacher_name,
          message: 'স্টাফের তথ্য আপডেট করা হয়েছে'
        };
      }

      // -------------------------------------------------------------
      // 7. ACADEMIC CLASSES
      // -------------------------------------------------------------
      case 'create_class': {
        const className = (args.name || args.class_name || '').trim();
        if (!className) {
          return { error: 'ক্লাসের নাম আবশ্যক' };
        }

        const parsedOrder = parseBanglaNumber(args.sort_order ?? args.serial);
        let sortOrder = Number.isFinite(parsedOrder) ? parsedOrder : null;
        if (sortOrder === null) {
          const { count } = await supabase
            .from('classes')
            .select('*', { count: 'exact', head: true })
            .eq('institution_id', instituteId);
          sortOrder = (count || 0) + 1;
        }

        const { data: newClass, error: classErr } = await supabase
          .from('classes')
          .insert({
            institution_id: instituteId,
            class_name: className,
            sort_order: sortOrder,
            created_at: new Date().toISOString()
          })
          .select('id, class_name, sort_order')
          .single();

        if (classErr) throw new Error(classErr.message);

        const directReply = `✅ নতুন শ্রেণি '${newClass.class_name}' তৈরি করা হয়েছে।`;
        return {
          success: true,
          data_changed: true,
          direct_reply: directReply,
          id: newClass.id,
          name: newClass.class_name,
          sort_order: newClass.sort_order,
          message: directReply,
          ui_autopilot: {
            target_view: 'classes',
            action_label: `নতুন শ্রেণি: ${newClass.class_name}`
          }
        };
      }

      case 'list_classes': {
        const { data, error } = await supabase
          .from('classes')
          .select('id, class_name, sort_order')
          .eq('institution_id', instituteId)
          .order('sort_order', { ascending: true });

        if (error) throw new Error(error.message);

        const rawSearch = String(args.search || '').trim();
        const filtered = rawSearch
          ? (data || []).filter((c: any) =>
              normalizeClassText(c.class_name).includes(normalizeClassText(rawSearch))
            )
          : data || [];

        const classNames = filtered.map((c: any) => c.class_name);
        const directReply =
          classNames.length > 0
            ? `মোট ${classNames.length}টি শ্রেণি রয়েছে: ${classNames.join(', ')}।`
            : 'এখনো কোনো শ্রেণি যুক্ত করা হয়নি।';

        return {
          total_classes: filtered.length,
          classes: filtered.map((c: any) => ({
            id: c.id,
            name: c.class_name,
            sort_order: c.sort_order
          })),
          direct_reply: directReply
        };
      }

      case 'delete_class': {
        const classId = await resolveClassId(supabase, instituteId, args.class_id);
        if (!classId) {
          return { error: 'শ্রেণিটি খুঁজে পাওয়া যায়নি' };
        }

        const { error } = await supabase
          .from('classes')
          .delete()
          .eq('institution_id', instituteId)
          .eq('id', classId);

        if (error) throw new Error(error.message);

        return {
          success: true,
          message: 'শ্রেণিটি সফলভাবে মুছে ফেলা হয়েছে ✅'
        };
      }

      // -------------------------------------------------------------
      // 8. SUPER ADMIN & SYSTEM MANAGEMENT
      // -------------------------------------------------------------
      case 'create_institution': {
        if (userRole !== 'super_admin' && userRole !== 'manager') {
          return { error: 'অনুমতি নেই: নতুন প্রতিষ্ঠান অ্যাকাউন্ট তৈরি করার অধিকার শুধুমাত্র প্ল্যাটফর্মের সুপার এডমিন বা ম্যানেজারের রয়েছে।' };
        }

        const normalizeBdPhone = (raw: unknown): string => {
          if (raw === null || raw === undefined) return '';
          const bnDigits = '০১২৩৪৫৬৭৮৯';
          const ascii = String(raw).replace(/[০-৯]/g, (d) => String(bnDigits.indexOf(d)));
          let digits = ascii.replace(/\D/g, '');
          if (digits.startsWith('8801') && digits.length === 13) {
            digits = digits.slice(2);
          } else if (digits.startsWith('88001') && digits.length === 14) {
            digits = digits.slice(3);
          } else if (digits.length === 10 && digits.startsWith('1')) {
            digits = `0${digits}`;
          }
          if (!digits || digits === '00000000000') return '';
          return digits;
        };

        const name = (args.name || '').trim();
        const phone = (args.phone || '').trim();
        const email = (args.email || '').trim().toLowerCase();
        const password = (args.password || '123456').trim(); // Default password 123456
        const address = (args.address || '').trim();
        const instType = args.institution_type || 'madrasah';
        const studentLimit = typeof args.student_limit === 'number' ? args.student_limit : 200; // Default student_limit 200
        const pkg = args.package || 'প্যাকেজ ২';
        const paymentType = args.payment_type || 'monthly';
        const yearStart = args.academic_year_start || new Date().toISOString().split('T')[0];

        if (!name || !phone || !email) {
          return { error: 'প্রতিষ্ঠানের নাম, ফোন নম্বর এবং ইমেইল প্রদান করতে হবে।' };
        }

        const normalizedPhone = normalizeBdPhone(phone);

        // 1. Pre-check institutions table for duplicate email (case-insensitive) or normalized phone
        const existingInsts: any[] = [];
        let pageFrom = 0;
        const pageSize = 1000;
        while (true) {
          const { data: rows, error: listErr } = await supabase
            .from('institutions')
            .select('id, name, email, phone, institute_code, config_json')
            .range(pageFrom, pageFrom + pageSize - 1);
          if (listErr) throw listErr;
          if (!rows || rows.length === 0) break;
          existingInsts.push(...rows);
          if (rows.length < pageSize) break;
          pageFrom += pageSize;
        }

        const duplicateInst = existingInsts.find((inst: any) => {
          const instEmail = (inst.email || '').trim().toLowerCase();
          if (instEmail && instEmail === email) return true;
          if (normalizedPhone) {
            const instPhone = normalizeBdPhone(inst.phone);
            if (instPhone && instPhone === normalizedPhone) return true;
          }
          return false;
        });

        if (duplicateInst) {
          const cfg = typeof duplicateInst.config_json === 'string'
            ? (() => { try { return JSON.parse(duplicateInst.config_json); } catch { return {}; } })()
            : (duplicateInst.config_json || {});
          const existingCode = duplicateInst.institute_code || cfg?.institute_code || '';
          return {
            error: `এই ইমেইল বা ফোন নম্বর দিয়ে ইতিমধ্যেই একটি প্রতিষ্ঠান রয়েছে (${duplicateInst.name}${existingCode ? ' - ' + existingCode : ''})। নতুন অ্যাকাউন্ট তৈরি করা যাবে না।`
          };
        }

        // Auto-generate institution code e.g. M-1024 or M-4829
        const instCode = args.institution_code || `M-${Math.floor(1000 + Math.random() * 9000)}`;

        // 2. Always create a brand-new Auth user — NEVER reuse an existing user ID
        const { data: authData, error: authError } = await supabase.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { name, madrasah_name: name, role: 'madrasah_admin' }
        });

        if (authError) {
          const errMsg = String(authError.message || '');
          const isDuplicateAuth =
            /already.*(registered|exists)|duplicate|email.*exists/i.test(errMsg) ||
            (authError as any).status === 422;
          if (isDuplicateAuth) {
            return {
              error: 'এই ইমেইল দিয়ে ইতিমধ্যেই একটি অ্যাকাউন্ট নিবন্ধিত রয়েছে। অন্য ইমেইল ব্যবহার করুন।'
            };
          }
          return { error: errMsg || 'অ্যাকাউন্ট তৈরি করতে সমস্যা হয়েছে।' };
        }

        const userId = authData?.user?.id;
        if (!userId) return { error: 'অ্যাকাউন্ট তৈরি করতে সমস্যা হয়েছে' };

        // 3. Double-check no existing institution row has this userId
        const { data: existingById, error: byIdErr } = await supabase
          .from('institutions')
          .select('id, name')
          .eq('id', userId)
          .maybeSingle();
        if (byIdErr) throw byIdErr;
        if (existingById) {
          return {
            error: `এই অ্যাকাউন্টের সাথে ইতিমধ্যেই একটি প্রতিষ্ঠান যুক্ত রয়েছে (${existingById.name})। নতুন অ্যাকাউন্ট তৈরি করা যাবে না।`
          };
        }

        const instPayload: any = {
          id: userId,
          name,
          email,
          phone,
          address: address || null,
          institution_type: instType,
          is_active: true,
          is_super_admin: false,
          status: 'active',
          config_json: {
            student_limit: studentLimit,
            institution_code: instCode,
            address: address,
            package: pkg,
            payment_type: paymentType,
            academic_year_start: yearStart,
            modules: {
              attendance: true,
              exam: true,
              results: true,
              admit_card: true,
              seat_plan: true,
              exam_routine: true,
              accounting: true,
              voice_broadcast: true,
              sms: true,
              certificates: true,
              class_routine: true,
              ai_voice_autopilot: false
            },
            result_engine: 'school',
            result_system: 'grading',
            fee_structure: 'monthly',
            ui_mode: 'madrasah'
          }
        };

        // Try attaching institute_code if column exists
        try {
          instPayload.institute_code = instCode;
        } catch {}

        // 4. Insert (never upsert) to prevent overwriting any existing institution
        let { data: inst, error: instErr } = await supabase.from('institutions').insert(instPayload).select().single();

        if (instErr) {
          if (instErr.code === '23505') {
            return {
              error: 'এই ইমেইল বা আইডি দিয়ে ইতিমধ্যেই একটি প্রতিষ্ঠান রয়েছে। নতুন অ্যাকাউন্ট তৈরি করা যাবে না।'
            };
          }
          delete instPayload.institute_code;
          const retryRes = await supabase.from('institutions').insert(instPayload).select().single();
          if (retryRes.error) {
            if (retryRes.error.code === '23505') {
              return {
                error: 'এই ইমেইল বা আইডি দিয়ে ইতিমধ্যেই একটি প্রতিষ্ঠান রয়েছে। নতুন অ্যাকাউন্ট তৈরি করা যাবে না।'
              };
            }
            throw new Error(retryRes.error.message);
          }
          inst = retryRes.data;
        }

        await supabase.from('profiles').upsert({
          id: userId,
          institution_id: userId,
          full_name: name,
          role: 'madrasah_admin',
          mobile: phone,
          is_active: true
        });

        return {
          success: true,
          institution_id: userId,
          name,
          email,
          phone,
          password,
          address: address || 'N/A',
          institution_code: instCode,
          package: pkg,
          student_limit: studentLimit,
          message: `নতুন প্রতিষ্ঠান '${name}' সফলভাবে তৈরি হয়েছে ✅ (কোড: ${instCode}, ইমেইল: ${email}, পাসওয়ার্ড: ${password}, ঠিকানা: ${address || 'N/A'}, শিক্ষার্থী লিমিট: ${studentLimit}, প্যাকেজ: ${pkg})`
        };
      }

      case 'list_institutions': {
        if (userRole !== 'super_admin' && userRole !== 'manager') {
          return { error: 'অনুমতি নেই: প্রতিষ্ঠানের তালিকা দেখার অধিকার শুধুমাত্র প্ল্যাটফর্মের সুপার এডমিন বা ম্যানেজারের রয়েছে।' };
        }

        let q = supabase
          .from('institutions')
          .select('id, name, phone, email, status, is_active, balance, institution_type, created_at');

        if (args.search) {
          const s = args.search.trim();
          q = q.or(`name.ilike.%${s}%,phone.ilike.%${s}%,email.ilike.%${s}%`);
        }
        if (args.status) {
          q = q.eq('status', args.status);
        }

        const { data, error } = await q.order('created_at', { ascending: false }).limit(20);
        if (error) throw new Error(error.message);

        return {
          total: (data || []).length,
          institutions: (data || []).map((i: any) => ({
            id: i.id,
            name: i.name,
            phone: i.phone || 'N/A',
            email: i.email || 'N/A',
            status: i.status || (i.is_active ? 'active' : 'inactive'),
            balance: Number(i.balance || 0),
            type: i.institution_type || 'madrasah'
          }))
        };
      }

      case 'update_institution_status': {
        if (userRole !== 'super_admin' && userRole !== 'manager') {
          return { error: 'অনুমতি নেই: প্রতিষ্ঠানের স্ট্যাটাস পরিবর্তন করার অধিকার শুধুমাত্র প্ল্যাটফর্মের সুপার এডমিন বা ম্যানেজারের রয়েছে।' };
        }

        let targetId = args.institution_id;
        const { data: found } = await supabase
          .from('institutions')
          .select('id, name')
          .or(`id.eq.${targetId},name.ilike.%${targetId}%`)
          .limit(1)
          .maybeSingle();

        if (found) targetId = found.id;

        const updateData: any = {};
        if (args.status) updateData.status = args.status;
        if (args.is_active !== undefined) updateData.is_active = args.is_active;
        if (args.balance !== undefined) updateData.balance = Number(args.balance);

        const { data, error } = await supabase
          .from('institutions')
          .update(updateData)
          .eq('id', targetId)
          .select('id, name, status, is_active')
          .single();

        if (error) throw new Error(error.message);

        return {
          success: true,
          institution_id: data.id,
          name: data.name,
          status: data.status,
          message: `'${data.name}' প্রতিষ্ঠানের স্ট্যাটাস আপডেট করা হয়েছে ✅`
        };
      }

      case 'get_superadmin_stats': {
        if (userRole !== 'super_admin' && userRole !== 'manager') {
          return { error: 'অনুমতি নেই: প্ল্যাটফর্মের সার্বিক রিপোর্ট দেখার অধিকার শুধুমাত্র সুপার এডমিন বা ম্যানেজারের রয়েছে।' };
        }

        const [instRes, studRes, teacherRes] = await Promise.all([
          supabase.from('institutions').select('id, status, is_active, balance'),
          supabase.from('students').select('*', { count: 'exact', head: true }),
          supabase.from('teachers').select('*', { count: 'exact', head: true })
        ]);

        const insts = instRes.data || [];
        const totalInsts = insts.length;
        const activeInsts = insts.filter((i: any) => i.is_active && i.status !== 'suspended').length;
        const suspendedInsts = insts.filter((i: any) => i.status === 'suspended').length;
        const totalBalance = insts.reduce((sum: number, i: any) => sum + Number(i.balance || 0), 0);

        return {
          total_institutions: totalInsts,
          active_institutions: activeInsts,
          suspended_institutions: suspendedInsts,
          total_students: studRes.count || 0,
          total_teachers: teacherRes.count || 0,
          total_platform_balance_bdt: totalBalance
        };
      }

      case 'recharge_institution_balance': {
        if (userRole !== 'super_admin' && userRole !== 'manager') {
          return { error: 'অনুমতি নেই: প্রতিষ্ঠানে রিচার্জ করার অধিকার শুধুমাত্র সুপার এডমিন বা ম্যানেজারের রয়েছে।' };
        }

        let targetId = args.institution_id;
        const { data: found } = await supabase
          .from('institutions')
          .select('id, name, balance')
          .or(`id.eq.${targetId},name.ilike.%${targetId}%`)
          .limit(1)
          .maybeSingle();

        if (!found) return { error: 'প্রতিষ্ঠানটি খুঁজে পাওয়া যায়নি' };
        targetId = found.id;

        const currentBal = Number(found.balance || 0);
        const addAmount = Number(args.amount || 0);
        const newBal = currentBal + addAmount;

        const { error: updateErr } = await supabase
          .from('institutions')
          .update({ balance: newBal })
          .eq('id', targetId);

        if (updateErr) throw new Error(updateErr.message);

        await supabase.from('transactions').insert({
          institution_id: targetId,
          amount: addAmount,
          transaction_id: `RECHARGE_AGENT_${Date.now()}`,
          sender_phone: 'SUPER_ADMIN_AGENT',
          description: args.remarks || 'Recharged by Super Admin Agent',
          type: 'credit',
          status: 'approved',
          module: 'recharge'
        });

        return {
          success: true,
          institution_id: targetId,
          name: found.name,
          recharged_amount: addAmount,
          new_balance: newBal,
          message: `'${found.name}' প্রতিষ্ঠানে ${addAmount} ৳ রিচার্জ করা হয়েছে ✅ (নতুন ব্যালেন্স: ${newBal} ৳)`
        };
      }

      case 'get_institution_transactions': {
        const searchKey = String(args.institution_id || instituteId || '').trim();

        // Search in institutions table by id, institute_code, name, or config_json
        const { data: insts } = await supabase
          .from('institutions')
          .select('id, name, balance, institute_code, config_json');

        const found = insts?.find((i: any) => {
          const idMatch = i.id === searchKey;
          const codeMatch = i.institute_code && String(i.institute_code).toLowerCase() === searchKey.toLowerCase();
          const configCode = (i.config_json as any)?.institute_code || (i.config_json as any)?.institution_code;
          const configCodeMatch = configCode && String(configCode).toLowerCase() === searchKey.toLowerCase();
          const nameMatch = i.name && i.name.toLowerCase().includes(searchKey.toLowerCase());
          return idMatch || codeMatch || configCodeMatch || nameMatch;
        });

        if (!found) return { error: `'${searchKey}' কোড বা নামের কোনো প্রতিষ্ঠান খুঁজে পাওয়া যায়নি` };

        // Permission check: Allowed if caller is super_admin/manager OR querying their own institution!
        const isOwn = instituteId && (instituteId === found.id || instituteId === 'system_super_admin');
        const isSuper = userRole === 'super_admin' || userRole === 'manager';
        if (!isSuper && !isOwn) {
          return { error: 'অনুমতি নেই: অন্য প্রতিষ্ঠানের লেনদেন দেখার অধিকার আপনার নেই।' };
        }

        const targetId = found.id;

        const { data: transactions, error } = await supabase
          .from('transactions')
          .select('*')
          .eq('institution_id', targetId)
          .order('created_at', { ascending: false })
          .limit(args.limit || 30);

        if (error) throw new Error(error.message);

        const currentBal = Number(found.balance || 0);
        let running = currentBal;

        // Walk backwards through transactions to compute balances before each transaction
        const timeline = (transactions || []).map((t: any) => {
          const amt = Number(t.amount || 0);
          const type = t.type;
          const status = t.status || 'approved';
          const balAfter = running;
          let balBefore = running;
          if (status === 'approved') {
            if (type === 'credit') {
              balBefore = running - amt;
              running = balBefore;
            } else if (type === 'debit') {
              balBefore = running + amt;
              running = balBefore;
            }
          }
          return {
            id: t.id,
            amount: amt,
            type: t.type,
            module: t.module,
            description: t.description,
            status: t.status,
            balance_before: Math.round(balBefore * 100) / 100,
            balance_after: Math.round(balAfter * 100) / 100,
            created_at: t.created_at
          };
        });

        // Filter voice recharge specific transactions
        const voiceTxs = timeline.filter((t: any) =>
          (t.module === 'voice' || (t.description && t.description.toLowerCase().includes('voice'))) &&
          t.type === 'credit'
        );

        const approvedVoiceTxs = voiceTxs.filter((t: any) => t.status === 'approved');
        const pendingVoiceTxs = voiceTxs.filter((t: any) => t.status === 'pending');
        const totalVoiceApproved = approvedVoiceTxs.reduce((sum: number, t: any) => sum + t.amount, 0);

        // Earliest approved voice recharge in this batch to find balance before voice recharge
        const earliestApprovedVoice = approvedVoiceTxs.length > 0 ? approvedVoiceTxs[approvedVoiceTxs.length - 1] : null;

        return {
          institution_id: targetId,
          institution_name: found.name,
          institute_code: found.institute_code || (found.config_json as any)?.institute_code || 'N/A',
          current_balance: currentBal,
          voice_recharge_summary: {
            total_voice_recharge_added: totalVoiceApproved,
            balance_before_voice_recharge: earliestApprovedVoice ? earliestApprovedVoice.balance_before : currentBal,
            approved_recharges: approvedVoiceTxs.map((t: any) => ({
              amount: t.amount,
              description: t.description,
              balance_before: t.balance_before,
              balance_after: t.balance_after,
              date: t.created_at
            })),
            pending_recharges: pendingVoiceTxs.map((t: any) => ({
              amount: t.amount,
              description: t.description,
              date: t.created_at
            }))
          },
          recent_transactions: timeline.slice(0, 10)
        };
      }

      // -------------------------------------------------------------
      // 9. IN-APP VISUAL AUTOPILOT NAVIGATION
      // -------------------------------------------------------------
      case 'navigate_app_screen': {
        const rawTarget = String(args.target_view || 'home').trim().toLowerCase();
        const targetView = ALLOWED_AUTOPILOT_VIEWS.has(rawTarget) ? rawTarget : 'home';
        const actionLabel = String(args.action_label || 'পেজ খোলা হচ্ছে').trim().slice(0, 120);

        const sanitizedHints: Record<string, string | number> = {};
        const blockedKeys = /password|secret|token|api_?key|pin|auth/i;

        // Backward-compatible: preserve any legacy nested prefill_hints object if supplied
        if (args.prefill_hints && typeof args.prefill_hints === 'object' && !Array.isArray(args.prefill_hints)) {
          for (const [k, v] of Object.entries(args.prefill_hints)) {
            if (!k || blockedKeys.test(k)) continue;
            if (typeof v === 'string' && v.trim()) {
              sanitizedHints[k] = v.trim().slice(0, 160);
            } else if (typeof v === 'number' && Number.isFinite(v)) {
              sanitizedHints[k] = v;
            }
          }
        }

        // Pack flat optional parameters into ui_autopilot.prefill_hints
        const flatHintKeys = [
          'class_name',
          'student_name',
          'fee_name',
          'amount',
          'exam_name',
          'search_query',
          'start_month',
          'end_month'
        ];
        for (const key of flatHintKeys) {
          const val = args[key];
          if (typeof val === 'string' && val.trim()) {
            sanitizedHints[key] = val.trim().slice(0, 160);
          } else if (typeof val === 'number' && Number.isFinite(val)) {
            sanitizedHints[key] = val;
          }
        }

        const clickTarget =
          typeof args.click_target === 'string' && args.click_target.trim()
            ? args.click_target.trim().slice(0, 120)
            : undefined;

        return {
          success: true,
          ui_autopilot: {
            target_view: targetView,
            action_label: actionLabel,
            ...(clickTarget ? { click_target: clickTarget } : {}),
            ...(Object.keys(sanitizedHints).length > 0 ? { prefill_hints: sanitizedHints } : {})
          },
          direct_reply: `✅ ${actionLabel || 'পেজ খোলা হয়েছে'}।`,
          message: `${actionLabel} চালু করা হয়েছে ✅`
        };
      }

      default:
        return { error: `অজানা টুল: ${toolName}` };
    }
  } catch (err: any) {
    console.error(`Error in tool ${toolName}:`, err);
    return {
      error: `টুল এক্সিকিউশন ব্যর্থ: ${err.message || 'Unknown database error'}`
    };
  }
}
