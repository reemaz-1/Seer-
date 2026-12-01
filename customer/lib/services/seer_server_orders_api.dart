import 'dart:convert';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// Opt-in, local-emulator ONLY order creation gateway.
/// Defaults OFF in all builds. Explicitly disabled in release mode.
/// This does not replace payment handling or modify Firestore rules.
class SeerServerOrdersApi {
  SeerServerOrdersApi({http.Client? client})
    : _client = client ?? http.Client();

  final http.Client _client;

  static const bool _requested = bool.fromEnvironment(
    'SEER_USE_LOCAL_ORDER_API',
    defaultValue: false,
  );
  static const String _url = String.fromEnvironment(
    'SEER_LOCAL_ORDER_API_URL',
    defaultValue: '',
  );

  static bool get localTestEnabled => _requested && !kReleaseMode;

  static Uri? _validatedLocalUrl() {
    final url = Uri.tryParse(_url);
    if (url == null ||
        url.scheme != 'http' ||
        !const ['10.0.2.2', '127.0.0.1', 'localhost'].contains(url.host) ||
        url.port != 5001 ||
        url.path != '/demo-seer/us-central1/seerCreateOrderApi' ||
        url.hasQuery ||
        url.hasFragment ||
        url.userInfo.isNotEmpty) {
      return null;
    }
    return url;
  }

  /// Creates the new order using server-owned pricing. The request must carry
  /// service intent only: never an amount, customer ID, or provider IDs.
  Future<ServerCreatedOrder> createOrder({
    required String expectedUid,
    required Map<String, dynamic> intent,
  }) async {
    if (!localTestEnabled) {
      throw const ServerOrderApiException('LOCAL_SERVER_ORDER_API_DISABLED');
    }
    final url = _validatedLocalUrl();
    if (url == null) {
      throw const ServerOrderApiException(
        'LOCAL_SERVER_ORDER_API_NOT_CONFIGURED',
      );
    }
    final user = FirebaseAuth.instance.currentUser;
    if (user == null || user.uid != expectedUid) {
      throw const ServerOrderApiException('LOGIN_REQUIRED');
    }
    if (!intent.containsKey('requestId') ||
        intent.containsKey('price') ||
        intent.containsKey('estimatedPrice') ||
        intent.containsKey('finalPrice') ||
        intent.containsKey('candidateProviderIds') ||
        intent.containsKey('customerId')) {
      throw const ServerOrderApiException('INVALID_ORDER_INTENT');
    }

    late final http.Response response;
    try {
      response = await _client
          .post(
            url,
            headers: {
              'Authorization': 'Bearer ${await user.getIdToken()}',
              'Content-Type': 'application/json',
            },
            body: jsonEncode(intent),
          )
          .timeout(const Duration(seconds: 18));
    } catch (error) {
      if (kDebugMode) {
        debugPrint('SEER_LOCAL_ORDER_API_ERROR code=NETWORK_OR_TIMEOUT');
      }
      throw const ServerOrderApiException('ORDER_SERVER_NETWORK_UNAVAILABLE');
    }

    Map<String, dynamic> result;
    try {
      final parsed = jsonDecode(response.body);
      if (parsed is! Map<String, dynamic>) {
        throw const FormatException('Expected JSON map');
      }
      result = parsed;
    } on FormatException {
      throw const ServerOrderApiException('INVALID_SERVER_RESPONSE');
    }

    if (response.statusCode != 200 && response.statusCode != 201) {
      final rawCode = result['error']?.toString() ?? '';
      final code = RegExp(r'^[A-Z0-9_]{1,70}$').hasMatch(rawCode)
          ? rawCode
          : 'ORDER_SERVER_UNAVAILABLE';
      if (kDebugMode) {
        debugPrint(
          'SEER_LOCAL_ORDER_API_ERROR http=${response.statusCode} code=$code',
        );
      }
      throw ServerOrderApiException(code);
    }

    final id = result['orderId'];
    final amount = result['price'];
    final rawProviders = result['candidateProviderIds'];
    final alreadyCreated = result['alreadyCreated'];
    if (id is! String ||
        id.isEmpty ||
        amount is! num ||
        amount < 0 ||
        (amount == 0 && intent['useFreeWash'] != true) ||
        !amount.isFinite ||
        rawProviders is! List ||
        rawProviders.isEmpty ||
        !rawProviders.every((id) => id is String && id.isNotEmpty) ||
        alreadyCreated is! bool) {
      throw const ServerOrderApiException('INVALID_SERVER_RESPONSE');
    }
    return ServerCreatedOrder(
      orderId: id,
      price: amount,
      providerIds: List<String>.from(rawProviders),
      alreadyCreated: alreadyCreated,
    );
  }

  void dispose() => _client.close();
}

class ServerCreatedOrder {
  const ServerCreatedOrder({
    required this.orderId,
    required this.price,
    required this.providerIds,
    required this.alreadyCreated,
  });
  final String orderId;
  final num price;
  final List<String> providerIds;
  final bool alreadyCreated;
}

class ServerOrderApiException implements Exception {
  const ServerOrderApiException(this.code);
  final String code;
  @override
  String toString() => code;
}
