import 'package:cloud_firestore/cloud_firestore.dart';

import 'order.dart';
import 'order_status_notification.dart';

/// Talks to the database (provider side).
class ProviderOrderModel {
  /// Takes an optional Firestore client; creates the current-order gateway.
  ProviderOrderModel({FirebaseFirestore? firestore})
    : _firestore = firestore ?? FirebaseFirestore.instance;

  final FirebaseFirestore _firestore;

  /// Takes no inputs; returns the shared orders collection.
  CollectionReference<Map<String, dynamic>> get _orders =>
      _firestore.collection('orders');

  /// The order this provider is working on now, or null when there is none.
  /// Updates live, so the screen changes as soon as the order does (#42).
  ///
  /// Only equality filters are used, so Firestore needs no composite index.
  Stream<ServiceOrder?> watchCurrentOrder(String providerId) {
    return _orders
        .where('providerId', isEqualTo: providerId)
        .where('status', whereIn: OrderStatus.active)
        .limit(1)
        .snapshots()
        .map(
          (snapshot) => snapshot.docs.isEmpty
              ? null
              : ServiceOrder.fromMap(
                  snapshot.docs.first.id,
                  snapshot.docs.first.data(),
                ),
        );
  }

  /// The orders this provider has finished (#40): completed ones, and ones
  /// the customer cancelled after this provider accepted them. Updates live.
  ///
  /// Only equality filters are used, so Firestore needs no composite index;
  /// the list is sorted on the phone by the controller.
  Stream<List<ServiceOrder>> watchPastOrders(String providerId) {
    return _orders
        .where('providerId', isEqualTo: providerId)
        .where('status', whereIn: OrderStatus.past)
        .snapshots()
        .map(
          (snapshot) => [
            for (final doc in snapshot.docs)
              ServiceOrder.fromMap(doc.id, doc.data()),
          ],
        );
  }

  /// Moves the order one step forward (#44): only from [from] to [to].
  ///
  /// Runs in a transaction, so a double tap or an order that changed in the
  /// meantime (for example cancelled by the customer) never skips a step.
  /// Throws [StateError] when the order is no longer at [from].
  Future<void> advanceStatus({
    required String orderId,
    required String from,
    required String to,
  }) async {
    final ref = _orders.doc(orderId);
    await _firestore.runTransaction((transaction) async {
      final snapshot = await transaction.get(ref);
      if (snapshot.data()?['status'] != from) {
        throw StateError('Order is no longer $from');
      }
      OrderStatusNotification.write(
        transaction,
        _firestore,
        orderId,
        snapshot.data()!,
        to,
      );
      transaction.update(ref, {
        'status': to,
        // When each step happened, e.g. arrivedAt, for history and reports.
        '${to}At': FieldValue.serverTimestamp(),
      });
    });
  }

  /// Starts an accepted future booking when it is within 12 hours of arrival.
  /// Reuses the existing activeOrderId lock and notification transaction.
  Future<void> beginScheduledJourney(String orderId, String providerId) async {
    final ref = _orders.doc(orderId);
    final providerRef = _firestore.collection('providers').doc(providerId);
    await _firestore.runTransaction((transaction) async {
      final orderSnapshot = await transaction.get(ref);
      final providerSnapshot = await transaction.get(providerRef);
      final data = orderSnapshot.data();
      if (data == null ||
          data['status'] != OrderStatus.scheduledAccepted ||
          data['providerId'] != providerId ||
          !providerSnapshot.exists) {
        throw StateError('الحجز لم يعد متاحًا');
      }
      final scheduled = (data['scheduledAt'] as Timestamp?)?.toDate();
      if (scheduled == null ||
          DateTime.now().isBefore(
            scheduled.subtract(const Duration(hours: 12)),
          )) {
        throw StateError('يمكن بدء التوجه قبل الموعد بـ12 ساعة');
      }
      final activeId =
          (providerSnapshot.data()?['activeOrderId'] as String?) ?? '';
      if (activeId.isNotEmpty && activeId != orderId) {
        final activeSnapshot = await transaction.get(_orders.doc(activeId));
        if (activeSnapshot.data()?['providerId'] == providerId &&
            OrderStatus.active.contains(activeSnapshot.data()?['status'])) {
          throw StateError('لديك طلب آخر قيد التنفيذ');
        }
      }
      OrderStatusNotification.write(
        transaction,
        _firestore,
        orderId,
        data,
        OrderStatus.onTheWay,
      );
      transaction.update(providerRef, {'activeOrderId': orderId});
      transaction.update(ref, {
        'status': OrderStatus.onTheWay,
        'onTheWayAt': FieldValue.serverTimestamp(),
      });
    });
  }

  /// Completes the service without claiming that a payment was received (#44).
  /// Payment status is owned by a separate verified payment backend.
  Future<void> completeOrder({required String orderId}) async {
    final ref = _orders.doc(orderId);
    await _firestore.runTransaction((transaction) async {
      final snapshot = await transaction.get(ref);
      if (snapshot.data()?['status'] != OrderStatus.inProgress) {
        throw StateError('Order is no longer ${OrderStatus.inProgress}');
      }
      final data = snapshot.data()!;
      final amount = data['price'] ?? data['estimatedPrice'];
      if (amount is! num || !amount.isFinite || amount < 0) {
        throw StateError('Order price is unavailable');
      }
      final providerId = (data['providerId'] as String?) ?? '';
      final providerRef = _firestore.collection('providers').doc(providerId);
      final providerSnapshot = providerId.isEmpty
          ? null
          : await transaction.get(providerRef);
      OrderStatusNotification.write(
        transaction,
        _firestore,
        orderId,
        snapshot.data()!,
        OrderStatus.completed,
      );
      final appointment = snapshot.data()?['scheduledAt'];
      if (providerSnapshot != null) {
        final providerUpdates = <String, dynamic>{};
        if (appointment is Timestamp) {
          providerUpdates['scheduledReservationTimes'] =
              FieldValue.arrayRemove([appointment]);
          providerUpdates['lastScheduledOrderId'] = orderId;
        }
        if (providerSnapshot.data()?['activeOrderId'] == orderId) {
          providerUpdates['activeOrderId'] = FieldValue.delete();
        }
        if (providerUpdates.isNotEmpty) {
          transaction.update(providerRef, providerUpdates);
        }
      }
      transaction.update(ref, {
        'status': OrderStatus.completed,
        // For historical orders only; new orders retain their single price.
        if (!data.containsKey('price')) 'finalPrice': amount,
        'completedAt': FieldValue.serverTimestamp(),
        // The day as text (e.g. 2026-10-05) lets "today's orders" be counted
        // with equality filters only, which needs no composite index.
        'completedDay': dayKey(DateTime.now()),
      });
    });
  }

  /// Sums the canonical amount ONCE for each completed order.
  /// Old orders can store both price and finalPrice, and combining two
  /// aggregate totals would accidentally count them twice. A future
  /// migration can backfill a single immutable field for scale.
  Future<double> sumEarnings(String providerId) async {
    final snapshot = await _orders
        .where('providerId', isEqualTo: providerId)
        .where('status', isEqualTo: OrderStatus.completed)
        .get();
    var total = 0.0;
    for (final doc in snapshot.docs) {
      final data = doc.data();
      final amount = data['price'] ?? data['finalPrice'] ?? data['estimatedPrice'];
      if (amount is num && amount.isFinite && amount >= 0) {
        total += amount.toDouble();
      }
    }
    return total;
  }

  /// Number of orders this provider completed today (#36).
  Future<int> countCompletedToday(String providerId) async {
    final result = await _orders
        .where('providerId', isEqualTo: providerId)
        .where('completedDay', isEqualTo: dayKey(DateTime.now()))
        .count()
        .get();
    return result.count ?? 0;
  }

  Future<double?> averageRating(String providerId) async {
    final provider = await _firestore
        .collection('providers')
        .doc(providerId)
        .get();
    return (provider.data()?['rating'] as num?)?.toDouble();
  }

  /// A date as "yyyy-MM-dd" in the phone's local time.
  static String dayKey(DateTime date) {
    // Takes a date component; returns two decimal digits.
    String two(int n) => n.toString().padLeft(2, '0');
    return '${date.year}-${two(date.month)}-${two(date.day)}';
  }
}
