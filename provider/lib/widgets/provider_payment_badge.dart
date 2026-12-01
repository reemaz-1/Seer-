import 'package:flutter/material.dart';

import '../models/order.dart';
import '../theme/order_colors.dart';

/// A small payment indicator, independent from the order's service status.
/// Absence of payment confirmation is not proof that an older order is unpaid.
class ProviderPaymentBadge extends StatelessWidget {
  const ProviderPaymentBadge({super.key, required this.order});

  final ServiceOrder order;

  /// Only trusted positive information is shown: confirmed paid, or an
  /// explicitly marked free wash. Unknown payment history shows no badge.
  static bool isVisible(ServiceOrder order) =>
      order.paymentStatus == 'paid' || order.usedFreeWash;

  @override
  Widget build(BuildContext context) {
    final free = order.usedFreeWash;
    final label = free ? 'مجاني' : 'مدفوع';
    final color = free ? CustomerColors.secondaryText : AppStatusColors.success;
    final background = free ? const Color(0xFFF1F3F7) : const Color(0xFFE7F4E8);

    return Semantics(
      label: free ? 'الخدمة مجانية' : 'الدفع مؤكد',
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: background,
          borderRadius: BorderRadius.circular(100),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(free ? Icons.card_giftcard_rounded : Icons.check_circle_rounded,
                size: 15, color: color),
            const SizedBox(width: 5),
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: color,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
