import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:moyasar/moyasar.dart';

import '../../services/seer_payments_api.dart';
import '../../theme/app_colors.dart';

/// SEER customer checkout. The backend owns amounts, IDs and paid status.
class SeerCheckoutPage extends StatefulWidget {
  const SeerCheckoutPage({
    super.key,
    required this.orderId,
    required this.price,
  });
  final String orderId;
  final num price; // Display only. Server determines payable amount.

  @override
  State<SeerCheckoutPage> createState() => _SeerCheckoutPageState();
}

class _SeerCheckoutPageState extends State<SeerCheckoutPage> {
  static const _publishableKey = String.fromEnvironment(
    'MOYASAR_PK_TEST',
    defaultValue: 'pk_test_paVB4ZvxTKmWPNMD1Di8fesCq2vaZu36z7RqiVD1pk_test_paVB4ZvxTKmWPNMD1Di8fesCq2vaZu36z7RqiVD1',
  );

  final _api = SeerPaymentsApi();
  Map<String, dynamic>? _session;
  String? _message;
  bool _busy = false;
  bool _showPaymentForm = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _api.dispose();
    super.dispose();
  }

  String get _status => _session?['status']?.toString() ?? 'not_started';
  bool get _locked => _status == 'pending' || _status == 'needs_review';
  bool get _paid => _status == 'paid';
  bool get _failed => _status == 'failed';
  String get _amountLabel => '${widget.price.toStringAsFixed(2)} ر.س';

  Future<void> _guard(Future<void> Function() fn) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await fn();
    } catch (error) {
      // Log the exception type/code only; never log credentials or card details.
      if (kDebugMode) {
        debugPrint(
          'SEER_PAYMENT_CHECKOUT_ERROR: ${error is PaymentApiException ? error.code : error.runtimeType}',
        );
      }
      if (mounted) setState(() => _message = paymentErrorText(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Opens the new-card form after the server reserves an idempotent payment ID.
  /// Preparing a new-card attempt does NOT charge the customer.
  Future<void> _prepareSelectedMethod() async {
    if (_publishableKey.isEmpty) {
      throw const PaymentApiException('PAYMENT_NOT_CONFIGURED');
    }
    final state = await _api.prepare(widget.orderId, 'new');
    if (!mounted) return;
    setState(() {
      _session = state;
      _showPaymentForm = state['status'] == 'ready';
    });
  }

  Future<void> _load() => _guard(() async {
    final status = await _api.status(widget.orderId);
    if (!mounted) return;
    setState(() {
      _session = status;
      _showPaymentForm = false;
    });
    if (!_paid && !_locked) {
      await _prepareSelectedMethod();
    }
  });

  Future<void> _refresh() => _guard(() async {
    final status = await _api.status(widget.orderId);
    if (!mounted) return;
    setState(() {
      _session = status;
      _showPaymentForm = status['status'] == 'ready';
    });
  });

  Future<void> _retryVerification() async {
    // No new payment is started here; each call fetches the SAME payment ID.
    for (final wait in [
      const Duration(seconds: 1),
      const Duration(seconds: 2),
    ]) {
      await Future<void>.delayed(wait);
      final result = await _api.status(widget.orderId);
      if (!mounted) return;
      setState(() => _session = result);
      if (result['status'] == 'paid' ||
          result['status'] == 'failed' ||
          result['status'] == 'needs_review') {
        break;
      }
    }
  }

  Future<void> _onGatewayResult(dynamic result) async {
    if (!mounted) return;
    // Only log safe type/status. Never log the response object, card data,
    // IDs, transaction URLs, tokens, or error response bodies.
    if (kDebugMode) {
      final safeResult = result is PaymentResponse
          ? 'PaymentResponse:${result.status.name}'
          : result.runtimeType.toString();
      debugPrint('SEER_MOYASAR_RESULT: $safeResult');
      if (result is ValidationError) {
        // The SDK may return a map of validation errors. Only report
        // allowlisted field NAMES; never print values or raw messages.
        final dynamic errors = result.errors;
        const safeNames = <String>{
          'amount',
          'currency',
          'description',
          'given_id',
          'id',
          'source',
          'source.type',
          'source.name',
          'source.number',
          'source.cvc',
          'source.month',
          'source.year',
          'source.expiry',
          'name',
          'number',
          'cvc',
          'month',
          'year',
          'expiry',
        };
        final safeFields = errors is Map
            ? errors.keys
                  .map((key) => key.toString())
                  .map((key) => safeNames.contains(key) ? key : 'other')
                  .toSet()
                  .join(',')
            : 'unavailable';
        final msg = result.message.toString().toLowerCase();
        // Debug-only hints: output ONLY an explicit allowlist of generic words.
        // Never print raw SDK messages, arbitrary words, error values, card data,
        // payment IDs, credentials, response bodies, or transaction URLs.
        const reasonVocabulary = <String>{
          'payment',
          'already',
          'created',
          'duplicate',
          'invalid',
          'required',
          'missing',
          'source',
          'number',
          'cvc',
          'month',
          'year',
          'amount',
          'currency',
          'description',
          'given_id',
          'expiry',
          'metadata',
          'uuid',
          'format',
          'merchant',
          'card',
          'supported',
          'minimum',
          'maximum',
          'expired',
          'status',
          'failed',
          'publishable',
          'unauthorized',
          'authentication',
          'permission',
          'identifier',
          'error',
          'declined',
          'not',
          'available',
          'type',
          'value',
          'field',
          'fields',
          'rejected',
        };
        final reasonWords =
            RegExp(r'[a-z_]{2,}')
                .allMatches(msg)
                .map((match) => match.group(0)!)
                .where(reasonVocabulary.contains)
                .toSet()
                .toList()
              ..sort();
        final safeReason = reasonWords.isEmpty ? 'none' : reasonWords.join(',');
        final errorShape = result.errors == null ? 'null' : 'map';
        debugPrint('SEER_MOYASAR_ERROR_SHAPE: $errorShape');
        debugPrint('SEER_MOYASAR_REASON_WORDS: $safeReason');

        final duplicate =
            msg.contains('already created') ||
            msg.contains('duplicate') ||
            msg.contains('already exists');
        debugPrint(
          'SEER_MOYASAR_INVALID_FIELDS: '
          '${safeFields.isEmpty ? "none" : safeFields}',
        );
        debugPrint(
          'SEER_MOYASAR_DUPLICATE_HINT: '
          '${duplicate ? "possible" : "not_detected"}',
        );
      }
    }
    // A client-side result alone is not proof of payment. Reconcile with server.
    await _guard(() async {
      final status = await _api.status(widget.orderId);
      if (!mounted) return;
      final state = status['status']?.toString() ?? 'unknown';
      if (kDebugMode) debugPrint('SEER_MOYASAR_SERVER_STATUS: $state');
      setState(() {
        _session = status;
        _showPaymentForm = state == 'ready';
        if (state == 'ready') {
          // Previously, SDK failures silently returned to the card form.
          _message = result is ValidationError
              ? 'تعذّر قبول بيانات البطاقة. تحقّق من الحقول.'
              : result is AuthError
              ? 'إعدادات خدمة الدفع غير صحيحة.'
              : result is NetworkError || result is TimeoutError
              ? 'انقطع الاتصال أثناء الدفع. تحقّق من حالة العملية قبل إعادة المحاولة.'
              : 'لم يصل تأكيد الدفع. تحقّق من حالة العملية قبل إعادة المحاولة.';
        }
      });
      if (state == 'pending') await _retryVerification();
    });
  }

  PaymentConfig get _config {
    final id = _session?['paymentId']?.toString();
    final amount = _session?['amount'];
    if (id == null || amount is! int) {
      throw StateError('Backend payment session required');
    }
    return PaymentConfig(
      publishableApiKey: _publishableKey,
      amount: amount,
      currency: 'SAR',
      description: 'SEER order ${widget.orderId}',
      metadata: {'order_id': widget.orderId, 'customer_id': _sessionOwnerId()},
      givenID: id,
      creditCard: CreditCardConfig(saveCard: false, manual: false),
    );
  }

  String _sessionOwnerId() => FirebaseAuth.instance.currentUser?.uid ?? '';

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: CustomerColors.fieldFill,
        appBar: AppBar(
          title: const Text(
            'الدفع',
            style: TextStyle(fontWeight: FontWeight.w800, fontSize: 19),
          ),
          elevation: 0,
          foregroundColor: CustomerColors.primaryText,
          backgroundColor: CustomerColors.fieldFill,
          centerTitle: true,
        ),
        body: SafeArea(
          child: Stack(
            children: [
              SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(20, 12, 20, 24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _totalCard(),
                    const SizedBox(height: 20),
                    if (_paid)
                      _notice(
                        Icons.verified_rounded,
                        'تم الدفع',
                        '',
                        const Color(0xFFE6F7ED),
                        const Color(0xFF127A43),
                      )
                    else if (_locked)
                      _notice(
                        Icons.hourglass_bottom_rounded,
                        _status == 'needs_review'
                            ? 'الدفع يحتاج مراجعة'
                            : 'الدفع قيد التحقق',
                        'انتظر نتيجة العملية قبل الدفع مرة أخرى.',
                        const Color(0xFFFFF1DA),
                        const Color(0xFF8A5900),
                      )
                    else if (_failed)
                      _notice(
                        Icons.info_outline_rounded,
                        'لم تكتمل العملية',
                        'يمكن المحاولة مرة أخرى.',
                        const Color(0xFFFFECEB),
                        const Color(0xFFAC3535),
                      ),
                    if (_failed &&
                        !_busy &&
                        _message == null &&
                        !_showPaymentForm) ...[
                      const SizedBox(height: 8),
                      TextButton(
                        onPressed: _load,
                        child: const Text('إعادة المحاولة'),
                      ),
                    ],
                    if (_message != null) ...[
                      const SizedBox(height: 12),
                      _notice(
                        Icons.error_outline_rounded,
                        'تعذر الدفع',
                        _message!,
                        const Color(0xFFFFECEB),
                        const Color(0xFFAC3535),
                      ),
                      const SizedBox(height: 8),
                      TextButton(
                        onPressed: _busy ? null : _load,
                        child: const Text('إعادة المحاولة'),
                      ),
                    ],
                    if (_busy && !_showPaymentForm) ...[
                      const SizedBox(height: 16),
                      const Center(child: CircularProgressIndicator()),
                    ],
                    if (!_paid && !_locked && _message == null) ...[
                      if (_showPaymentForm &&
                          _session?['status'] == 'ready') ...[
                        const SizedBox(height: 12),
                        _paymentForm(),
                      ],
                    ],
                    if (_locked || _status == 'needs_review') ...[
                      const SizedBox(height: 12),
                      TextButton.icon(
                        onPressed: _busy ? null : _refresh,
                        icon: const Icon(Icons.refresh_rounded),
                        label: const Text('التحقق من الدفع'),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _totalCard() => Container(
    padding: const EdgeInsets.all(22),
    decoration: BoxDecoration(
      color: CustomerColors.darkPanel,
      borderRadius: BorderRadius.circular(22),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'المبلغ المطلوب',
          style: TextStyle(color: Color(0xFFD0D9E7), fontSize: 14),
        ),
        const SizedBox(height: 8),
        Text(
          _session?['amount'] is int
              ? '${((_session!['amount'] as int) / 100).toStringAsFixed(2)} ر.س'
              : _amountLabel,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 32,
            fontWeight: FontWeight.w800,
          ),
        ),
      ],
    ),
  );

  Widget _paymentForm() => Container(
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(18),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          'معلومات البطاقة',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 12),
        CreditCard(
          key: ValueKey(_session?['paymentId']),
          config: _config,
          onPaymentResult: _onGatewayResult,
          locale: const Localization.ar(),
        ),
      ],
    ),
  );

  Widget _notice(
    IconData icon,
    String title,
    String body,
    Color bg,
    Color fg,
  ) => Container(
    margin: const EdgeInsets.only(bottom: 10),
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      color: bg,
      borderRadius: BorderRadius.circular(15),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, color: fg),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: TextStyle(color: fg, fontWeight: FontWeight.w800),
              ),
              if (body.isNotEmpty) ...[
                const SizedBox(height: 5),
                Text(body, style: TextStyle(color: fg, fontSize: 12)),
              ],
            ],
          ),
        ),
      ],
    ),
  );
}
