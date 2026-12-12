package demo.order;

final class InventoryService {
    int stock() {
        ExecutionProbe.capture();
        return 12;
    }
}
