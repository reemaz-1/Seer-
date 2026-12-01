import '../models/complaint.dart';
import '../models/complaints_model.dart';

/// CONTROLLER for the admin complaints screens (#54, #55).
class ComplaintsController {
  /// Creates the controller; [model] can be injected in tests.
  ComplaintsController({ComplaintsModel? model})
      : _model = model ?? ComplaintsModel();

  final ComplaintsModel _model;

  static const _pendingLabel = 'قيد المراجعة';
  static const _resolvedLabel = 'تمت المعالجة';
  static const _compensatedLabel = 'تم التعويض';

  /// Arabic names of the order statuses, as the customer app shows them.
  static const _orderStatusLabels = {
    'pending': 'بانتظار مزود خدمة',
    'accepted': 'تم قبول الطلب',
    'onTheWay': 'في الطريق',
    'arrived': 'وصل المزود',
    'inProgress': 'قيد التنفيذ',
    'completed': 'مكتمل',
    'cancelled': 'ملغي',
    'rejected': 'مرفوض',
    'autoCancelled': 'ملغي تلقائياً',
  };

    /// Story #54: all complaints, newest first.
  Stream<List<Complaint>> getComplaintsList() => _model.streamAll();

  /// Story #55: one complaint.
  Future<Complaint?> getComplaintDetails(String id) => _model.fetchById(id);

  /// Story #55: how many complaints exist about one user, a customer or a
  /// provider.
  Future<int> getComplaintCountAgainst(String userId) =>
      _model.countAgainst(userId);

static const _staleError = 'هذه الشكوى عولجت مسبقاً أو لم تعد موجودة.';
  static const _resolveFailedError =
      'تعذّر تحديث حالة الشكوى. تحقق من الاتصال وحاول مرة أخرى.';
  static const _notCustomerError = 'التعويض متاح لشكاوى العملاء فقط.';

  /// Story #55: follows one complaint live.
  Stream<Complaint?> watchComplaint(String id) => _model.watchById(id);

  /// Story #55: marks a complaint as resolved.
  ///
  /// Parameters: [id] is the complaint document id.
  /// Returns: null when it worked, or a message to show the admin.
  Future<String?> resolveComplaint(String id) async {
    try {
      await _model.markResolved(id);
      return null;
    } on StateError {
      return _staleError;
    } catch (_) {
      return _resolveFailedError;
    }
  }

  /// Stories #64, #65: resolves a customer complaint and gives the customer
  /// a free car cleaning.
  ///
  /// Parameters: [id] is the complaint document id.
  /// Returns: null when it worked, or a message to show the admin.
  Future<String?> compensateComplaint(String id) async {
    try {
      await _model.markCompensated(id);
      return null;
    } on StateError catch (e) {
      return e.message == 'not a customer' ? _notCustomerError : _staleError;
    } catch (_) {
      return _resolveFailedError;
    }
  }

  /// Returns the Arabic label of a complaint status.
  ///
  /// Parameters: [status] is a [ComplaintStatus] value.
  static String statusLabel(String status, {bool compensated = false}) =>
      status != ComplaintStatus.resolved
          ? _pendingLabel
          : (compensated ? _compensatedLabel : _resolvedLabel);

  /// Returns the Arabic label of an order status (unknown values are shown
  /// as they are).
  ///
  /// Parameters: [status] is an order status, or null when unknown.
  static String orderStatusLabel(String? status) {
    if (status == null || status.isEmpty) return '-';
    return _orderStatusLabels[status] ?? status;
  }

  /// Formats a date as 2026/11/03 14:05.
  ///
  /// Parameters: [date] is the date, or null while the server time is pending.
  /// Returns: the text, or "-" when there is no date yet.
  static String formatDate(DateTime? date) {
    if (date == null) return '-';
    String two(int n) => n.toString().padLeft(2, '0');
    return '${date.year}/${two(date.month)}/${two(date.day)} '
        '${two(date.hour)}:${two(date.minute)}';
  }

   /// Returns the short order number shown to people, like the customer app.
  ///
  /// Parameters: [orderId] is the Firestore order id.
  /// Returns: the first 8 characters in upper case, prefixed by #.
  static String orderReference(String orderId) {
    final short = orderId.length > 8 ? orderId.substring(0, 8) : orderId;
    return '\u2066#${short.toUpperCase()}\u2069';
  }

  /// Returns the complaint number: the order number followed by -C for a
  /// customer complaint or -P for a provider complaint.
  static String complaintReference(String orderId, String complainantType) {
    final short = orderId.length > 8 ? orderId.substring(0, 8) : orderId;
    final side = complainantType == 'provider' ? 'P' : 'C';
    return '\u2066#${short.toUpperCase()}-$side\u2069';
  }

  /// Formats a price with two decimals and the currency.
  ///
  /// Parameters: [price] is the amount, or null when unknown.
  static String formatPrice(num? price) =>
      price == null ? '-' : '${price.toStringAsFixed(2)} ر.س';
}