import 'package:flutter/material.dart';

import '../theme/app_colors.dart';
import 'plate_number_field.dart';

/// Read-only Saudi plate, drawn like the plate input in registration:
/// Eastern digits and Arabic letters on top, Western digits and Latin
/// letters below, and the KSA column on the side.
class PlateNumberView extends StatelessWidget {
  /// Creates the plate.
  ///
  /// Parameters: [digits] in Western form, the [arabicLetters] and the
  /// matching [englishLetters].
  const PlateNumberView({
    super.key,
    required this.digits,
    required this.arabicLetters,
    required this.englishLetters,
  });

  /// Builds a plate from the strings saved in Firestore.
  ///
  /// Both strings are saved as `"<digits> <letters>"`, so they are split at
  /// the first space. Missing Latin letters are derived from the Arabic
  /// ones with the shared plate letter table.
  ///
  /// Parameters: [arabic] is the saved Arabic plate and [latin] the saved
  /// Latin plate (may be empty).
  /// Returns: a [PlateNumberView] ready to display.
  factory PlateNumberView.fromStored({
    Key? key,
    required String arabic,
    String latin = '',
  }) {
    final arabicParts = _split(arabic);
    final latinParts = _split(latin);

    final digits = _toWesternDigits(
      latinParts.$1.isNotEmpty ? latinParts.$1 : arabicParts.$1,
    );
    final arabicLetters = arabicParts.$2.replaceAll(' ', '');
    final englishLetters = latinParts.$2.isNotEmpty
        ? latinParts.$2.replaceAll(' ', '').toUpperCase()
        : arabicLetters.characters
            .map((ch) => kPlateArabicToEnglish[ch] ?? '')
            .join();

    return PlateNumberView(
      key: key,
      digits: digits,
      arabicLetters: arabicLetters,
      englishLetters: englishLetters,
    );
  }

  final String digits;
  final String arabicLetters;
  final String englishLetters;

  static const _ksa = ['K', 'S', 'A'];
  static const _dividerWidth = 1.2;
  static const _ksaWidth = 20.0;

  /// Splits a saved plate into its digits and letters.
  ///
  /// Parameters: [value] is the saved plate text.
  /// Returns: a record of (digits, letters); empty strings when missing.
  static (String, String) _split(String value) {
    final trimmed = value.trim();
    final space = trimmed.indexOf(' ');
    if (space < 0) return (trimmed, '');
    return (trimmed.substring(0, space), trimmed.substring(space + 1).trim());
  }

  /// Converts Eastern Arabic digits to Western digits.
  ///
  /// Parameters: [value] may mix both digit forms.
  /// Returns: the same digits in Western form.
  static String _toWesternDigits(String value) => value.characters
      .map((ch) => kEasternToWesternDigits[ch] ?? ch)
      .join();

  /// Converts Western digits to Eastern Arabic digits.
  ///
  /// Parameters: [value] is the digits in Western form.
  /// Returns: the same digits in Eastern Arabic form.
  static String _toEasternDigits(String value) => value.characters
      .map((ch) => kWesternToEasternDigits[ch] ?? ch)
      .join();

  static const _cellWidth = 17.0;
  static const _topHeight = 26.0;
  static const _bottomHeight = 22.0;
  static const _sidePadding = 6.0;

  // Fixed widths with room for 4 digits and 3 letters, so the plate keeps
  // the same size whatever is written on it.
  static const _digitsWidth = _cellWidth * 4 + _sidePadding * 2;
  static const _lettersWidth = _cellWidth * 3 + _sidePadding * 2;

  /// Builds one row of characters, centered in its section.
  ///
  /// Parameters: [chars] to show, their font [size] and the row [height].
  /// Returns: a row of fixed-width cells.
  Widget _row(List<String> chars, double size, double height) {
    return SizedBox(
      height: height,
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          for (final ch in chars)
            SizedBox(
              width: _cellWidth,
              child: Center(
                child: Text(
                  ch,
                  maxLines: 1,
                  style: TextStyle(
                    fontSize: size,
                    fontWeight: FontWeight.w700,
                    color: CustomerColors.primaryText,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  /// Builds a thin dividing line.
  ///
  /// Parameters: [vertical] picks the line direction.
  /// Returns: a sized colored box.
  Widget _divider({required bool vertical}) {
    return Container(
      width: vertical ? _dividerWidth : null,
      height: vertical ? null : _dividerWidth,
      color: CustomerColors.primaryText,
    );
  }

  /// Builds one section of the plate (digits or letters) with its two rows.
  ///
  /// Parameters: the section [width], the [top] row and the [bottom] row.
  /// Returns: a fixed-width column.
  Widget _section(double width, List<String> top, List<String> bottom) {
    return SizedBox(
      width: width,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          _row(top, 15, _topHeight),
          _divider(vertical: false),
          _row(bottom, 12, _bottomHeight),
        ],
      ),
    );
  }

  /// Builds the plate.
  ///
  /// The digits and letters sections always have the same width, and their
  /// characters are centered, so the plate size never changes.
  ///
  /// Parameters: [context] is the build context.
  /// Returns: a bordered plate laid out left to right.
  @override
  Widget build(BuildContext context) {
    final digitChars = digits.characters.toList();
    // Letters are entered from right to left, so the first letter is drawn
    // on the right.
    final arabicRow = arabicLetters.characters.toList().reversed.toList();
    final englishRow = englishLetters.characters.toList().reversed.toList();

    return Directionality(
      textDirection: TextDirection.ltr,
      child: Container(
        decoration: BoxDecoration(
          color: CustomerColors.background,
          border: Border.all(
            color: CustomerColors.primaryText,
            width: _dividerWidth,
          ),
          borderRadius: BorderRadius.circular(8),
        ),
        clipBehavior: Clip.antiAlias,
        child: IntrinsicHeight(
          child: Row(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _section(
                _digitsWidth,
                [for (final digit in digitChars) _toEasternDigits(digit)],
                digitChars,
              ),
              _divider(vertical: true),
              _section(_lettersWidth, arabicRow, englishRow),
              _divider(vertical: true),
              SizedBox(
                width: _ksaWidth,
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    for (final letter in _ksa)
                      Text(
                        letter,
                        style: const TextStyle(
                          fontSize: 9,
                          height: 1.1,
                          fontWeight: FontWeight.w700,
                          color: CustomerColors.primaryText,
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
