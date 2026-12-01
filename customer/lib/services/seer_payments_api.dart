import 'dart:convert';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// Authenticated, server-owned payment API. Card numbers/CVC never pass here.
class SeerPaymentsApi {
  SeerPaymentsApi({http.Client? client}) : _client = client ?? http.Client();

  final http.Client _client;
  static const configuredUrl = String.fromEnvironment(
    'SEER_PAYMENTS_API_BASE',
    defaultValue: 'https://seer-moyasar-sandbox-api.onrender.com/payments',
  );

  Future<Map<String, dynamic>> call(
    String action, [
    Map<String, dynamic> fields = const {},
  ]) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) throw const PaymentApiException('LOGIN_REQUIRED');
    if (configuredUrl.isEmpty) {
      throw const PaymentApiException('PAYMENT_NOT_CONFIGURED');
    }
    final url = Uri.parse(configuredUrl);
    if (kReleaseMode && url.scheme != 'https') {
      throw const PaymentApiException('PAYMENT_NOT_CONFIGURED');
    }
    final response = await _client
        .post(
          url,
          headers: {
            'Authorization': 'Bearer ${await user.getIdToken()}',
            'Content-Type': 'application/json',
          },
          body: jsonEncode({'action': action, ...fields}),
        )
        .timeout(const Duration(seconds: 18));
    late final Map<String, dynamic> decoded;
    try {
      final dynamic parsed = jsonDecode(response.body);
      if (parsed is! Map<String, dynamic>) {
        throw const FormatException('Invalid server response');
      }
      decoded = parsed;
    } on FormatException {
      if (kDebugMode) {
        debugPrint(
          'SEER_PAYMENT_API_ERROR action=$action http=${response.statusCode} code=INVALID_SERVER_RESPONSE',
        );
      }
      throw const PaymentApiException('INVALID_SERVER_RESPONSE');
    }
    if (response.statusCode != 200) {
      final code =
          decoded['error']?.toString() ?? 'PAYMENT_TEMPORARILY_UNAVAILABLE';
      if (kDebugMode) {
        // A safe error code only: no auth token, payment key or card data.
        final safeCode = RegExp(r'^[A-Z0-9_]{1,60}$').hasMatch(code)
            ? code
            : 'UNKNOWN';
        debugPrint(
          'SEER_PAYMENT_API_ERROR action=$action http=${response.statusCode} code=$safeCode',
        );
      }
      throw PaymentApiException(code);
    }
    return decoded;
  }

  Future<Map<String, dynamic>> prepare(String orderId, String method) =>
      call('prepare', {'orderId': orderId, 'method': method});
  Future<Map<String, dynamic>> status(String orderId) =>
      call('status', {'orderId': orderId});

  void dispose() => _client.close();
}

class PaymentApiException implements Exception {
  const PaymentApiException(this.code);
  final String code;
  @override
  String toString() => code;
}

String paymentErrorText(Object error) {
  if (error is PaymentApiException) {
    switch (error.code) {
      case 'LOGIN_REQUIRED':
        return 'يجب تسجيل الدخول لإكمال الدفع.';
      case 'ORDER_NOT_FOUND':
        return 'الطلب غير متاح.';
      case 'SERVICE_NOT_COMPLETED':
        return 'الدفع متاح بعد اكتمال الخدمة.';
      case 'INVALID_PRICE':
        return 'تعذر تحديد السعر. تواصل مع الدعم.';
      case 'GATEWAY_UNAVAILABLE':
        return 'تعذر الاتصال بخدمة الدفع. تحقق من العملية قبل المحاولة.';
      case 'GATEWAY_REJECTED':
        return 'لم تُقبل العملية. تحقق من حالتها قبل إعادة الدفع.';
      case 'PAYMENT_NOT_CONFIGURED':
      case 'PAYMENT_CONFIGURATION_ERROR':
      case 'SANDBOX_KEY_REQUIRED':
        return 'الدفع غير متاح حاليًا. تواصل مع الدعم.';
      case 'ORDER_CHANGED_REVIEW_REQUIRED':
      case 'PAYMENT_ALREADY_USED':
        return 'العملية تحتاج مراجعة من الدعم.';
      case 'PAYMENT_TEMPORARILY_UNAVAILABLE':
      case 'INVALID_SERVER_RESPONSE':
        return 'خدمة الدفع غير متاحة حاليًا. تحقق من العملية قبل المحاولة.';
      default:
        return 'تعذر إكمال الدفع. تحقق من العملية قبل المحاولة.';
    }
  }
  return 'تعذر الاتصال. تحقق من حالة الدفع قبل إعادة المحاولة.';
}
