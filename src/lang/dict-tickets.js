/**
 * Bilingual dictionary part owned by the tickets/admin migration worker.
 * Namespace: tickets.*
 * EN is the default, AR holds the original Arabic verbatim.
 */
module.exports = {
  en: {
    // ===== shared =====
    'tickets.common.not_in_ticket': '{{E:error}} This command only works inside tickets.',
    'tickets.common.not_in_ticket_channel': '{{E:error}} This command only works inside ticket channels.',
    'tickets.common.no_admin': '{{E:error}} You do not have Administrator permission.',
    'tickets.common.owner_or_staff': '{{E:error}} Only the ticket owner or support staff can do that.',

    // ===== tickets.addticketbutton =====
    'tickets.addticketbutton.button_label': '{{E:send}} Open Ticket',
    'tickets.addticketbutton.panel_prompt': '{{E:ticket}} Press to open a ticket:',
    'tickets.addticketbutton.sent': '{{E:success}} Ticket button sent!',

    // ===== tickets.adduser =====
    'tickets.adduser.added': '{{E:success}} Added <@{user}> to the ticket.',

    // ===== tickets.close =====
    'tickets.close.closed': '{{E:lock}} Ticket closed. The channel will be deleted soon...',

    // ===== tickets.delete =====
    'tickets.delete.deleting': '{{E:trash}} Deleting the ticket...',

    // ===== tickets.removeuser =====
    'tickets.removeuser.removed': '{{E:success}} Removed <@{user}> from the ticket.',

    // ===== tickets.rename =====
    'tickets.rename.renamed': '{{E:success}} Ticket renamed to: {name}',

    // ===== tickets.setticketlog =====
    'tickets.setticketlog.success': '{{E:success}} Ticket log channel set successfully!',

    // ===== tickets.setuprating =====
    'tickets.setuprating.enabled': '{{E:success}} Ticket rating enabled.',
    'tickets.setuprating.disabled': '{{E:error}} Ticket rating disabled.',

    // ===== tickets.ticketsetup =====
    'tickets.ticketsetup.def_title': 'Tickets',
    'tickets.ticketsetup.def_description': 'Choose the ticket category that suits you {{E:heart}}',
    'tickets.ticketsetup.def_button_label': 'Open Ticket',
    'tickets.ticketsetup.def_welcome': 'Welcome {user} to your ticket! Please describe your inquiry or issue in detail and the support team will reply to you soon.',
    'tickets.ticketsetup.def_cat1_name': 'General Support',
    'tickets.ticketsetup.def_cat1_desc': 'For general inquiries and issues',
    'tickets.ticketsetup.def_cat2_name': 'Store & Purchases',
    'tickets.ticketsetup.def_cat2_desc': 'For buying ranks, services and products',
    'tickets.ticketsetup.def_cat3_name': 'Complaints & Suggestions',
    'tickets.ticketsetup.def_cat3_desc': 'To file a complaint or suggestion to management',
    'tickets.ticketsetup.def_cat4_name': 'Applications & Management',
    'tickets.ticketsetup.def_cat4_desc': 'To apply for a rank or request a partnership',
    'tickets.ticketsetup.select_placeholder': 'Select the ticket type',
    'tickets.ticketsetup.no_admin': 'You do not have Administrator permission to run this command.',
    'tickets.ticketsetup.panel_sent': '{{E:success}} Custom ticket panel sent successfully in: <#{channel}>',

    // ===== tickets.ticket =====
    'tickets.ticket.default_reason': 'Closed by staff command',
    'tickets.ticket.prefix_default_reason': 'Closed via #ticket close command',
    'tickets.ticket.close_generating': '{{E:lock}} **Generating the interactive transcript and closing the ticket in 5 seconds...**\nReason: `{reason}`',
    'tickets.ticket.prefix_close_notice': '{{E:lock}} **The transcript will be saved and the ticket deleted in 5 seconds...**\nReason: `{reason}`',
    'tickets.ticket.log_title': '{{E:lock}} Ticket closed with interactive transcript saved',
    'tickets.ticket.log_field_channel': '{{E:ticket}} Channel name',
    'tickets.ticket.log_field_owner': '{{E:user}} Ticket owner',
    'tickets.ticket.log_field_closed_by': '{{E:moderation}} Closed by',
    'tickets.ticket.log_field_web': '{{E:language}} Web viewer',
    'tickets.ticket.log_web_link': '[View interactive transcript]({url})',
    'tickets.ticket.log_field_reason': '{{E:applications}} Reason',
    'tickets.ticket.rate_title': '{{E:star}} Support experience rating',
    'tickets.ticket.rate_desc': 'Hello **{user}**!\nYour ticket in **{guild}** has been closed.\n\n{{E:language}} **Interactive transcript link:** [Click here to view the ticket]({url})\nPlease rate the support performance by clicking the stars below:',
    'tickets.ticket.rate_5': '{{E:star}} 5 Excellent',
    'tickets.ticket.staff_only': '{{E:error}} This command is for support staff only.',
    'tickets.ticket.prefix_staff_only': '{{E:error}} For support staff only.',
    'tickets.ticket.already_claimed': '{{E:warn}} This ticket is already claimed by: <@{user}>',
    'tickets.ticket.claimed': '{{E:welcome}} **{user} claimed the ticket and will handle it now.**',
    'tickets.ticket.prefix_claimed': '{{E:welcome}} {user} claimed the ticket.',
    'tickets.ticket.not_claimed': '{{E:warn}} This ticket is not currently claimed by anyone.',
    'tickets.ticket.unclaimed': '{{E:refresh}} {user} unclaimed the ticket, it is now available to everyone.',
    'tickets.ticket.prefix_unclaimed': '{{E:refresh}} Ticket claim removed.',
    'tickets.ticket.transferred': '{{E:refresh}} **Ticket successfully transferred to {user}.**',
    'tickets.ticket.prefix_transferred': '{{E:refresh}} Ticket transferred to {user}.',
    'tickets.ticket.transcript_fail': '{{E:error}} Failed to generate the interactive transcript for this ticket.',
    'tickets.ticket.prefix_transcript_fail': '{{E:error}} Failed to generate the transcript.',
    'tickets.ticket.transcript_done': '{{E:logs}} **Here you go, ticket transcript extracted successfully!**',
    'tickets.ticket.prefix_transcript_done': '{{E:logs}} Ticket transcript generated:',
    'tickets.ticket.added': '{{E:success}} Added {user} to the ticket.',
    'tickets.ticket.removed': '{{E:success}} Removed {user} from the ticket.',
    'tickets.ticket.prefix_need_staff_mention': '{{E:error}} Please mention a support staff member.',
    'tickets.ticket.prefix_need_member_mention': '{{E:error}} Please mention the member.',
    'tickets.ticket.prefix_usage': '{{E:error}} Usage:\n`#ticket close [reason]`\n`#ticket claim`\n`#ticket unclaim`\n`#ticket transfer @staff`\n`#ticket transcript`\n`#ticket add @user`\n`#ticket remove @user`',
  },
  ar: {
    // ===== shared =====
    'tickets.common.not_in_ticket': '{{E:error}} هذا الأمر يعمل فقط داخل التذاكر.',
    'tickets.common.not_in_ticket_channel': '{{E:error}} هذا الأمر يعمل فقط داخل قنوات التذاكر.',
    'tickets.common.no_admin': '{{E:error}} لا تملك صلاحية الأدمن.',
    'tickets.common.owner_or_staff': '{{E:error}} هذا الخيار متاح لصاحب التذكرة أو طاقم الدعم الفني فقط.',

    // ===== tickets.addticketbutton =====
    'tickets.addticketbutton.button_label': '{{E:send}} فتح تذكرة',
    'tickets.addticketbutton.panel_prompt': '{{E:ticket}} اضغط لفتح تذكرة:',
    'tickets.addticketbutton.sent': '{{E:success}} تم إرسال زر التذكرة!',

    // ===== tickets.adduser =====
    'tickets.adduser.added': '{{E:success}} تمت إضافة <@{user}> للتذكرة.',

    // ===== tickets.close =====
    'tickets.close.closed': '{{E:lock}} تم إغلاق التذكرة. سيتم حذف الروم قريباً...',

    // ===== tickets.delete =====
    'tickets.delete.deleting': '{{E:trash}} جاري حذف التذكرة...',

    // ===== tickets.removeuser =====
    'tickets.removeuser.removed': '{{E:success}} تمت إزالة <@{user}> من التذكرة.',

    // ===== tickets.rename =====
    'tickets.rename.renamed': '{{E:success}} تم تغيير اسم التذكرة إلى: {name}',

    // ===== tickets.setticketlog =====
    'tickets.setticketlog.success': '{{E:success}} تم تعيين روم سجلات التذاكر بنجاح!',

    // ===== tickets.setuprating =====
    'tickets.setuprating.enabled': '{{E:success}} تم تفعيل تقييم التذاكر.',
    'tickets.setuprating.disabled': '{{E:error}} تم تعطيل تقييم التذاكر.',

    // ===== tickets.ticketsetup =====
    'tickets.ticketsetup.def_title': 'التذاكر',
    'tickets.ticketsetup.def_description': 'قم باختيار قسم التذكرة المناسب لك {{E:heart}}',
    'tickets.ticketsetup.def_button_label': 'فتح تذكرة | Open Ticket',
    'tickets.ticketsetup.def_welcome': 'مرحباً بك {user} في تذكرتك! يرجى كتابة استفسارك أو مشكلتك بالتفصيل وسيقوم فريق الدعم بالرد عليك قريباً.',
    'tickets.ticketsetup.def_cat1_name': 'الدعم الفني العام',
    'tickets.ticketsetup.def_cat1_desc': 'للاستفسارات والمشاكل العامة',
    'tickets.ticketsetup.def_cat2_name': 'قسم الشراء والمتجر',
    'tickets.ticketsetup.def_cat2_desc': 'لشراء الرتب والخدمات والمنتجات',
    'tickets.ticketsetup.def_cat3_name': 'الشكاوى والاقتراحات',
    'tickets.ticketsetup.def_cat3_desc': 'لتقديم شكوى أو اقتراح للإدارة',
    'tickets.ticketsetup.def_cat4_name': 'التقديم والإدارة',
    'tickets.ticketsetup.def_cat4_desc': 'للتقديم على رتبة أو طلب شراكة',
    'tickets.ticketsetup.select_placeholder': 'اختر نوع التذكرة',
    'tickets.ticketsetup.no_admin': '{{E:error}} لا تملك صلاحية الأدمن لتنفيذ هذا الأمر.',
    'tickets.ticketsetup.panel_sent': '{{E:success}} تم إرسال لوحة التذاكر المخصصة بنجاح في القناة: <#{channel}>',

    // ===== tickets.ticket =====
    'tickets.ticket.default_reason': 'تم الإغلاق بواسطة أمر المشرف',
    'tickets.ticket.prefix_default_reason': 'تم الإغلاق بأمر #ticket close',
    'tickets.ticket.close_generating': '{{E:lock}} **جاري توليد السجل التفاعلي وإغلاق التذكرة خلال 5 ثوانٍ...**\nالسبب: `{reason}`',
    'tickets.ticket.prefix_close_notice': '{{E:lock}} **سيتم حفظ السجل وحذف التذكرة خلال 5 ثوانٍ...**\nالسبب: `{reason}`',
    'tickets.ticket.log_title': '{{E:lock}} تم إغلاق تذكرة وحفظ السجل التفاعلي',
    'tickets.ticket.log_field_channel': '{{E:ticket}} اسم الروم',
    'tickets.ticket.log_field_owner': '{{E:user}} صاحب التذكرة',
    'tickets.ticket.log_field_closed_by': '{{E:moderation}} أغلقت بواسطة',
    'tickets.ticket.log_field_web': '{{E:language}} عارض الويب',
    'tickets.ticket.log_web_link': '[مشاهدة السجل التفاعلي مباشرة]({url})',
    'tickets.ticket.log_field_reason': '{{E:applications}} السبب',
    'tickets.ticket.rate_title': '{{E:star}} تقييم تجربة الدعم الفني',
    'tickets.ticket.rate_desc': 'مرحباً **{user}**!\nتم إغلاق تذكرتك في سيرفر **{guild}**.\n\n{{E:language}} **رابط السجل التفاعلي:** [اضغط هنا لمشاهدة التذكرة]({url})\nيرجى تقييم أداء الدعم الفني بالضغط على النجوم أدناه:',
    'tickets.ticket.rate_5': '{{E:star}} 5 ممتاز',
    'tickets.ticket.staff_only': '{{E:error}} هذا الأمر مخصص لطاقم الدعم الفني فقط.',
    'tickets.ticket.prefix_staff_only': '{{E:error}} مخصص لطاقم الدعم الفني فقط.',
    'tickets.ticket.already_claimed': '{{E:warn}} هذه التذكرة مستلمة بالفعل بواسطة: <@{user}>',
    'tickets.ticket.claimed': '{{E:welcome}} **قام {user} باستلام التذكرة وسيقوم بمتابعتها الآن.**',
    'tickets.ticket.prefix_claimed': '{{E:welcome}} قام {user} باستلام التذكرة.',
    'tickets.ticket.not_claimed': '{{E:warn}} هذه التذكرة ليست مستلمة من أحد حالياً.',
    'tickets.ticket.unclaimed': '{{E:refresh}} قام {user} بإلغاء استلام التذكرة، وأصبحت متاحة للجميع.',
    'tickets.ticket.prefix_unclaimed': '{{E:refresh}} تم إلغاء استلام التذكرة.',
    'tickets.ticket.transferred': '{{E:refresh}} **تم تحويل التذكرة بنجاح إلى المسؤول {user}.**',
    'tickets.ticket.prefix_transferred': '{{E:refresh}} تم تحويل التذكرة إلى {user}.',
    'tickets.ticket.transcript_fail': '{{E:error}} فشل في توليد السجل التفاعلي لهذه التذكرة.',
    'tickets.ticket.prefix_transcript_fail': '{{E:error}} فشل في توليد السجل.',
    'tickets.ticket.transcript_done': '{{E:logs}} **تفضل، تم استخراج سجل التذكرة بنجاح!**',
    'tickets.ticket.prefix_transcript_done': '{{E:logs}} تم توليد سجل التذكرة:',
    'tickets.ticket.added': '{{E:success}} تمت إضافة {user} إلى التذكرة.',
    'tickets.ticket.removed': '{{E:success}} تمت إزالة {user} من التذكرة.',
    'tickets.ticket.prefix_need_staff_mention': '{{E:error}} يرجى منشن موظف الدعم.',
    'tickets.ticket.prefix_need_member_mention': '{{E:error}} يرجى منشن العضو.',
    'tickets.ticket.prefix_usage': '{{E:error}} الاستخدام:\n`#ticket close [reason]`\n`#ticket claim`\n`#ticket unclaim`\n`#ticket transfer @staff`\n`#ticket transcript`\n`#ticket add @user`\n`#ticket remove @user`',
  },
};
