import 'package:flutter/material.dart';

import '../models/order.dart';
import '../services/seer_payments_api.dart';
import '../theme/app_colors.dart';
import '../views/customer/seer_checkout_page.dart';

/// A single payment action displayed immediately below the final order price.
/// It never treats the service completion flag as proof of payment.
class SeerOrderPaymentCard extends StatefulWidget {
  const SeerOrderPaymentCard({super.key, required this.order});
  final ServiceOrder order;

  @override
  State<SeerOrderPaymentCard> createState() => _SeerOrderPaymentCardState();
}

class _SeerOrderPaymentCardState extends State<SeerOrderPaymentCard> {
  final _api = SeerPaymentsApi();
  String? _paymentStatus;
  bool _loading = true;
  bool _loadFailed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant SeerOrderPaymentCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.order.id != widget.order.id) {
      _paymentStatus = null;
      _loading = true;
      _load();
    }
  }

  @override
  void dispose() {
    _api.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (!mounted) return;
    setState(() => _loading = true);
    try {
      final orderId = widget.order.id;
      final result = await _api.status(orderId);
      if (!mounted || widget.order.id != orderId) return;
      setState(() {
        _paymentStatus = result['status']?.toString();
        _loadFailed = false;
        _loading = false;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _loadFailed = true;
          _loading = false;
        });
      }
    }
  }

  Future<void> _openCheckout() async {
    final price = widget.order.price;
    if (price == null || price <= 0) return;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            SeerCheckoutPage(orderId: widget.order.id, price: price),
      ),
    );
    if (mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    if (!_loading && !_loadFailed && _paymentStatus == 'paid') {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 10),
        child: Text(
          'تم الدفع',
          textAlign: TextAlign.center,
          style: TextStyle(
            color: Color(0xFF168450),
            fontWeight: FontWeight.w700,
          ),
        ),
      );
    }

    final needsCheck =
        _paymentStatus == 'pending' || _paymentStatus == 'needs_review';
    return SizedBox(
      width: double.infinity,
      child: FilledButton(
        onPressed: _loading
            ? null
            : _loadFailed
            ? _load
            : _openCheckout,
        style: FilledButton.styleFrom(
          backgroundColor: CustomerColors.accent,
          padding: const EdgeInsets.symmetric(vertical: 14),
        ),
        child: Text(
          _loading
              ? 'جارٍ التحقق'
              : _loadFailed
              ? 'إعادة المحاولة'
              : needsCheck
              ? 'التحقق من الدفع'
              : 'ادفع',
        ),
      ),
    );
  }
}
