import sys
from PySide6.QtGui import QColor, QPalette
from PySide6.QtWidgets import QApplication, QDialog

from controllers.app_controller import AppController
from views.login_dialog import LoginDialog
from views.main_window import MainWindow


LIGHT_QSS = """
QWidget {
    color: #0F172A;
    font-family: "Segoe UI", Arial, sans-serif;
    font-size: 13px;
}
QMainWindow, QDialog, QScrollArea, QStackedWidget {
    background-color: #F8FAFC;
    color: #0F172A;
}
QLabel {
    color: #0F172A;
    background-color: transparent;
}
QLabel#pageTitle {
    font-size: 19px;
    font-weight: bold;
    color: #0F172A;
}
QLabel#pageSubtitle {
    font-size: 12px;
    color: #64748B;
}
QLabel#sectionTitle {
    font-size: 13px;
    font-weight: bold;
    color: #0F172A;
}
QFrame#topBar {
    background-color: #FFFFFF;
    border: none;
    border-bottom: 1px solid #E2E8F0;
}
QFrame#card {
    background-color: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 8px;
}
QFrame#kpiCard {
    background-color: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 8px;
}
QFrame#summaryBox {
    background-color: #F8FAFC;
    border: 1px solid #E2E8F0;
    border-radius: 8px;
}
QFrame#warnBanner {
    background-color: #FFFBEB;
    border: 1px solid #FDE68A;
    border-radius: 8px;
}
QLineEdit, QTextEdit, QPlainTextEdit, QSpinBox, QDoubleSpinBox, QDateEdit {
    background-color: #FFFFFF;
    color: #0F172A;
    border: 1px solid #CBD5E1;
    border-radius: 6px;
    padding: 6px 10px;
    min-height: 24px;
    selection-background-color: #14532D;
    selection-color: #FFFFFF;
}
QLineEdit:disabled {
    background-color: #F1F5F9;
    color: #475569;
}
QLineEdit:focus, QTextEdit:focus, QComboBox:focus {
    border: 1.5px solid #14532D;
}
QComboBox {
    background-color: #FFFFFF;
    color: #0F172A;
    border: 1px solid #CBD5E1;
    border-radius: 6px;
    padding: 5px 10px;
    min-height: 24px;
}
QComboBox QAbstractItemView {
    background-color: #FFFFFF;
    color: #0F172A;
    selection-background-color: #DCFCE7;
    selection-color: #14532D;
}
QCheckBox {
    color: #0F172A;
    spacing: 6px;
}
QPushButton {
    background-color: #FFFFFF;
    color: #1E293B;
    border: 1px solid #CBD5E1;
    border-radius: 6px;
    padding: 6px 12px;
    min-height: 24px;
    font-weight: 600;
}
QPushButton:hover {
    background-color: #F1F5F9;
}
QPushButton#primaryBtn {
    background-color: #14532D;
    color: #FFFFFF;
    border: 1px solid #14532D;
    padding: 7px 14px;
}
QPushButton#primaryBtn:hover {
    background-color: #166534;
}
QPushButton#secondaryBtn {
    background-color: #FFFFFF;
    color: #334155;
    border: 1px solid #CBD5E1;
}
QPushButton#dangerBtn {
    background-color: #FEF2F2;
    color: #B91C1C;
    border: 1px solid #FECACA;
}
QPushButton#dangerBtn:hover {
    background-color: #FEE2E2;
}
QPushButton#tblEditBtn {
    background-color: #FFFFFF;
    color: #334155;
    border: 1px solid #CBD5E1;
    border-radius: 4px;
    padding: 2px 8px;
    min-height: 18px;
    font-size: 11px;
}
QPushButton#tblEditBtn:hover {
    background-color: #F1F5F9;
}
QPushButton#tblPdfBtn {
    background-color: #ECFDF5;
    color: #14532D;
    border: 1px solid #A7F3D0;
    border-radius: 4px;
    padding: 2px 8px;
    min-height: 18px;
    font-size: 11px;
}
QPushButton#tblPdfBtn:hover {
    background-color: #D1FAE5;
}
QPushButton#tblWarnBtn {
    background-color: #FFFBEB;
    color: #92400E;
    border: 1px solid #FDE68A;
    border-radius: 4px;
    padding: 2px 8px;
    min-height: 18px;
    font-size: 11px;
}
QPushButton#tblDelBtn {
    background-color: #FEF2F2;
    color: #B91C1C;
    border: 1px solid #FECACA;
    border-radius: 4px;
    padding: 2px 8px;
    min-height: 18px;
    font-size: 11px;
}
QPushButton#tblDelBtn:hover {
    background-color: #FEE2E2;
}
QTableWidget {
    background-color: #FFFFFF;
    alternate-background-color: #F8FAFC;
    color: #0F172A;
    gridline-color: #E2E8F0;
    border: 1px solid #E2E8F0;
    border-radius: 6px;
}
QTableWidget::item {
    color: #0F172A;
    padding: 5px 8px;
}
QTableWidget::item:selected {
    background-color: #DCFCE7;
    color: #14532D;
}
QHeaderView::section {
    background-color: #F8FAFC;
    color: #475569;
    font-weight: bold;
    font-size: 11px;
    border: none;
    border-bottom: 1px solid #E2E8F0;
    border-right: 1px solid #F1F5F9;
    padding: 8px 8px;
}
"""


def apply_light_theme(app: QApplication):
    app.setStyle("Fusion")
    palette = QPalette()
    palette.setColor(QPalette.Window, QColor("#F8FAFC"))
    palette.setColor(QPalette.WindowText, QColor("#0F172A"))
    palette.setColor(QPalette.Base, QColor("#FFFFFF"))
    palette.setColor(QPalette.AlternateBase, QColor("#F8FAFC"))
    palette.setColor(QPalette.ToolTipBase, QColor("#FFFFFF"))
    palette.setColor(QPalette.ToolTipText, QColor("#0F172A"))
    palette.setColor(QPalette.Text, QColor("#0F172A"))
    palette.setColor(QPalette.Button, QColor("#FFFFFF"))
    palette.setColor(QPalette.ButtonText, QColor("#0F172A"))
    palette.setColor(QPalette.Highlight, QColor("#14532D"))
    palette.setColor(QPalette.HighlightedText, QColor("#FFFFFF"))
    palette.setColor(QPalette.PlaceholderText, QColor("#94A3B8"))
    app.setPalette(palette)
    app.setStyleSheet(LIGHT_QSS)


def main():
    app = QApplication(sys.argv)
    apply_light_theme(app)
    controller = AppController()

    login = LoginDialog(controller)
    if login.exec() != QDialog.Accepted:
        sys.exit(0)

    window = MainWindow(controller)
    window.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
