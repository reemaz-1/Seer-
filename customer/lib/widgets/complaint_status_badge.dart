import 'package:flutter/material.dart';

import '../controllers/my_complaints_controller.dart';
import '../theme/app_colors.dart';

/// A small coloured label that shows the status of a complaint:
/// amber "under review", green "resolved", or blue "compensated" when the
/// admin gave a free car cleaning for it (#65).
class ComplaintStatusBadge extends StatelessWidget {
  const ComplaintStatusBadge({
    super.key,
    required this.resolved,
    this.compensated = false,
  });

  /// True when the complaint was resolved by the admin.
  final bool resolved;

  /// True when the admin compensated the customer for it.
  final bool compensated;

  static const _compensatedLabel = 'تم التعويض';
  static const _compensatedColor = Color(0xFF1565C0);
  static const _compensatedBackground = Color(0xFFE3F0FD);

  @override
  Widget build(BuildContext context) {
    final color = !resolved
        ? const Color(0xFF8A5B00)
        : compensated
        ? _compensatedColor
        : AppStatusColors.success;
    final background = !resolved
        ? const Color(0xFFFFF4DB)
        : compensated
        ? _compensatedBackground
        : const Color(0xFFE6F4EA);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            !resolved
                ? Icons.hourglass_top_rounded
                : compensated
                ? Icons.card_giftcard_rounded
                : Icons.check_circle_outline,
            size: 14,
            color: color,
          ),
          const SizedBox(width: 4),
          Text(
            !resolved
                ? MyComplaintsController.pendingLabel
                : compensated
                ? _compensatedLabel
                : MyComplaintsController.resolvedLabel,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: color,
            ),
          ),
        ],
      ),
    );
  }
}