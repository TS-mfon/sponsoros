// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {QuotaGuard} from "../src/QuotaGuard.sol";
import {Call, PaymentContext} from "../src/ISponsor.sol";
import {PositiveCounter} from "../src/PositiveCounter.sol";

interface Vm {
    function prank(address caller) external;
    function warp(uint256 timestamp) external;
    function expectRevert(bytes calldata reason) external;
    function expectRevert(bytes4 selector) external;
}

contract QuotaGuardTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 private constant PROJECT = keccak256("test project");
    bytes32 private constant OTHER_PROJECT = keccak256("second project");
    bytes32 private constant FIRST = keccak256("first reservation");
    bytes32 private constant SECOND = keccak256("second reservation");
    bytes32 private constant THIRD = keccak256("third reservation");
    address private constant ISSUER = address(0x1000);
    address private constant ALICE = address(0xA);
    address private constant BOB = address(0xB);
    address private constant CAROL = address(0xC);
    uint256 private constant EXPOSURE = 100_000;

    QuotaGuard private guard;
    PositiveCounter private counter;

    function setUp() public {
        vm.warp(5 days + 1 hours);
        guard = new QuotaGuard(address(this), ISSUER, 4 * EXPOSURE, 8 * EXPOSURE);
        counter = new PositiveCounter();
        _publish(PROJECT, _policy(1), false);
    }

    function testWillPayInterfaceAndDirectAccounting() public {
        require(QuotaGuard.willPay.selector == 0x1e0cf379);
        require(guard.supportsInterface(0x1e0cf379));
        require(guard.supportsInterface(0x01ffc9a7));
        require(!guard.supportsInterface(0xffffffff));

        QuotaGuard.ReservationRequest memory request = _request(PROJECT, 1, ALICE, 2, 1);
        _reserve(FIRST, request);
        PaymentContext memory context = _context(FIRST, request);

        vm.prank(ALICE);
        require(guard.willPay(context));
        vm.prank(ALICE);
        require(guard.willPay(context));

        context.sender = CAROL;
        vm.prank(CAROL);
        require(!guard.willPay(context));

        QuotaGuard.QuotaSnapshot memory a = guard.quota(PROJECT, ALICE);
        QuotaGuard.QuotaSnapshot memory b = guard.quota(PROJECT, BOB);
        require(a.walletDailyUsed == 1 && a.projectDailyReservedWei == EXPOSURE);
        require(b.walletDailyUsed == 0 && b.globalDailyReservedWei == EXPOSURE);
    }

    function testReservationBindsEveryNativePaymentField() public {
        QuotaGuard.ReservationRequest memory request = _request(PROJECT, 1, ALICE, 2, 1);
        _reserve(FIRST, request);
        PaymentContext memory context = _context(FIRST, request);

        context.chainId = block.chainid + 1;
        require(!guard.willPay(context));
        context.chainId = block.chainid;
        context.nonce = request.nonce + 1;
        require(!guard.willPay(context));
        context.nonce = request.nonce;
        context.gasLimit = request.gasLimit + 1;
        require(!guard.willPay(context));
        context.gasLimit = request.gasLimit;
        context.maxFeePerGas = request.maxFeePerGas + 1;
        require(!guard.willPay(context));
        context.maxFeePerGas = request.maxFeePerGas;
        context.maxPriorityFeePerGas = 0;
        require(!guard.willPay(context));
        context.maxPriorityFeePerGas = request.maxPriorityFeePerGas;
        context.calls[0].to = CAROL;
        require(!guard.willPay(context));
        context.calls[0].to = request.target;
        context.calls[0].value = 1;
        require(!guard.willPay(context));
        context.calls[0].value = 0;
        context.calls[0].data = abi.encodeCall(counter.setPositive, (uint256(10)));
        require(!guard.willPay(context));
        context.calls[0].data = request.data;
        context.payerData = hex"010203";
        require(!guard.willPay(context));
        context.payerData = abi.encode(FIRST);
        context.calls = new Call[](2);
        require(!guard.willPay(context));
        vm.prank(CAROL);
        require(!guard.willPay(_context(FIRST, request)));
    }

    function testPolicyRestrictionsAndPreviewLeaveQuotaUntouched() public view {
        QuotaGuard.ReservationRequest memory request = _request(PROJECT, 1, CAROL, 1, 1);
        _expectDecision(request, QuotaGuard.Decision.WalletIneligible);
        request.sender = ALICE;
        request.target = CAROL;
        _expectDecision(request, QuotaGuard.Decision.UnsupportedTarget);
        request.target = address(counter);
        request.data = hex"1234";
        _expectDecision(request, QuotaGuard.Decision.UnsupportedFunction);
        request.data = abi.encodeCall(counter.values, (CAROL));
        _expectDecision(request, QuotaGuard.Decision.UnsupportedFunction);
        request.data = abi.encodeCall(counter.setPositive, (uint256(7)));
        request.value = 1;
        _expectDecision(request, QuotaGuard.Decision.ValueNotAllowed);
        request.value = 0;
        request.gasLimit = 100_001;
        _expectDecision(request, QuotaGuard.Decision.InvalidGas);
        request.gasLimit = 50_000;
        request.maxPriorityFeePerGas = 3;
        _expectDecision(request, QuotaGuard.Decision.InvalidFees);
        request.maxPriorityFeePerGas = 1;
        request.expiresAt = uint64(block.timestamp + 301);
        _expectDecision(request, QuotaGuard.Decision.InvalidExpiry);
        request.expiresAt = uint64(block.timestamp + 100);
        (QuotaGuard.Decision decision, uint256 exposure) = guard.preview(request);
        require(decision == QuotaGuard.Decision.Allowed && exposure == EXPOSURE);
        require(guard.quota(PROJECT, ALICE).projectDailyUsed == 0);
    }

    function testWalletQuotaIsIndependentAndSurvivesPolicyPublication() public {
        _reserve(FIRST, _request(PROJECT, 1, ALICE, 1, 1));
        _publish(PROJECT, _policy(3), false);
        require(guard.policy(PROJECT).version == 3);

        QuotaGuard.ReservationRequest memory next = _request(PROJECT, 3, ALICE, 2, 1);
        _expectDecision(next, QuotaGuard.Decision.WalletDailyQuota);
        _reserve(SECOND, _request(PROJECT, 3, BOB, 1, 1));
        require(guard.quota(PROJECT, BOB).projectDailyUsed == 2);
        require(guard.quota(PROJECT, BOB).walletDailyUsed == 1);
        vm.prank(ALICE);
        require(!guard.willPay(_context(FIRST, _request(PROJECT, 1, ALICE, 1, 1))));
    }

    function testCompetingRequestsAdmitAliceFirst() public {
        _verifyCompetingRequests(ALICE, BOB);
    }

    function testCompetingRequestsAdmitBobFirst() public {
        _verifyCompetingRequests(BOB, ALICE);
    }

    function testDailyProjectBudgetBlocksAdditionalExposure() public {
        QuotaGuard.Policy memory policy = _policy(2);
        policy.dailyBudgetWei = EXPOSURE;
        _publish(PROJECT, policy, false);
        _reserve(FIRST, _request(PROJECT, 2, ALICE, 1, 1));
        _expectDecision(_request(PROJECT, 2, BOB, 1, 1), QuotaGuard.Decision.ProjectDailyBudget);
    }

    function testWeeklyProjectBudgetSurvivesDailyReset() public {
        QuotaGuard.Policy memory policy = _policy(2);
        policy.dailyBudgetWei = EXPOSURE;
        policy.weeklyBudgetWei = EXPOSURE;
        _publish(PROJECT, policy, false);
        _reserve(FIRST, _request(PROJECT, 2, ALICE, 1, 1));

        vm.warp(6 days);
        _expectDecision(_request(PROJECT, 2, BOB, 1, 1), QuotaGuard.Decision.ProjectWeeklyBudget);
        QuotaGuard.QuotaSnapshot memory snapshot = guard.quota(PROJECT, BOB);
        require(snapshot.projectDailyReservedWei == 0 && snapshot.projectWeeklyReservedWei == EXPOSURE);
    }

    function testWeeklyProjectCountSurvivesDailyReset() public {
        QuotaGuard.Policy memory policy = _policy(2);
        policy.projectDaily = 1;
        policy.projectWeekly = 1;
        _publish(PROJECT, policy, false);
        _reserve(FIRST, _request(PROJECT, 2, ALICE, 1, 1));

        vm.warp(6 days);
        _expectDecision(_request(PROJECT, 2, BOB, 1, 1), QuotaGuard.Decision.ProjectWeeklyQuota);
    }

    function testDailyGlobalBudgetAppliesAcrossProjects() public {
        guard = new QuotaGuard(address(this), ISSUER, EXPOSURE, 8 * EXPOSURE);
        _publish(PROJECT, _policy(1), false);
        _publish(OTHER_PROJECT, _policy(1), false);
        _reserve(FIRST, _request(PROJECT, 1, ALICE, 1, 1));
        _expectDecision(_request(OTHER_PROJECT, 1, BOB, 1, 1), QuotaGuard.Decision.GlobalDailyBudget);
        require(guard.quota(OTHER_PROJECT, BOB).projectDailyUsed == 0);
    }

    function testWeeklyGlobalBudgetAppliesAcrossProjects() public {
        guard = new QuotaGuard(address(this), ISSUER, EXPOSURE, EXPOSURE);
        _publish(PROJECT, _policy(1), false);
        _publish(OTHER_PROJECT, _policy(1), false);
        _reserve(FIRST, _request(PROJECT, 1, ALICE, 1, 1));

        vm.warp(6 days);
        _expectDecision(_request(OTHER_PROJECT, 1, BOB, 1, 1), QuotaGuard.Decision.GlobalWeeklyBudget);
        vm.warp(11 days);
        _expectDecision(_request(OTHER_PROJECT, 1, BOB, 1, 1), QuotaGuard.Decision.Allowed);
    }

    function testUnknownDisabledAndSupersededPoliciesRemainIneligible() public {
        _expectDecision(_request(OTHER_PROJECT, 1, ALICE, 1, 1), QuotaGuard.Decision.UnknownProject);
        QuotaGuard.Policy memory policy = _policy(2);
        policy.enabled = false;
        _publish(PROJECT, policy, true);
        _expectDecision(_request(PROJECT, 2, ALICE, 1, 1), QuotaGuard.Decision.PolicyDisabled);

        vm.expectRevert(QuotaGuard.InvalidPolicy.selector);
        _publish(PROJECT, _policy(1), false);
        _publish(PROJECT, _policy(3), false);
        _expectDecision(_request(PROJECT, 2, ALICE, 1, 1), QuotaGuard.Decision.PolicyVersionMismatch);
    }

    function testReservationsExpireAcrossUtcBoundaryAndWeeklyUsagePersists() public {
        vm.warp(6 days - 30);
        QuotaGuard.ReservationRequest memory first = _request(PROJECT, 1, ALICE, 1, 1);
        _expectDecision(first, QuotaGuard.Decision.InvalidExpiry);
        first.expiresAt = uint64(6 days);
        _reserve(FIRST, first);
        vm.warp(6 days);
        vm.prank(ALICE);
        require(!guard.willPay(_context(FIRST, first)));
        require(guard.quota(PROJECT, ALICE).walletDailyUsed == 0);
        require(guard.quota(PROJECT, ALICE).walletWeeklyUsed == 1);
        _reserve(SECOND, _request(PROJECT, 1, ALICE, 1, 1));
        vm.warp(7 days);
        _expectDecision(_request(PROJECT, 1, ALICE, 2, 1), QuotaGuard.Decision.WalletWeeklyQuota);
        vm.warp(11 days);
        require(guard.quota(PROJECT, ALICE).walletWeeklyUsed == 0);
        require(guard.quota(PROJECT, ALICE).projectLifetimeUsed == 2);
    }

    function testIssuancePermissionsAndActiveNonceAcrossProjects() public {
        QuotaGuard.ReservationRequest memory request = _request(PROJECT, 1, ALICE, 1, 1);
        vm.expectRevert(QuotaGuard.OnlyIssuer.selector);
        guard.reserve(FIRST, request);
        _reserve(FIRST, request);
        QuotaGuard.Reservation memory saved = guard.reservation(FIRST);
        require(saved.projectId == PROJECT && saved.dataHash == keccak256(request.data));
        require(saved.sender == ALICE && saved.nonce == request.nonce && saved.expiresAt == request.expiresAt);
        vm.expectRevert(QuotaGuard.ReservationAlreadyExists.selector);
        _reserve(FIRST, request);
        vm.expectRevert(QuotaGuard.InvalidReservationId.selector);
        _reserve(bytes32(0), request);
        _publish(OTHER_PROJECT, _policy(1), false);
        _expectDecision(_request(OTHER_PROJECT, 1, ALICE, 1, 1), QuotaGuard.Decision.SenderNonceReserved);
    }

    function testEmergencyPauseAndLifetimeCeilings() public {
        guard.setProjectLifetimeLimit(PROJECT, 1);
        QuotaGuard.ReservationRequest memory request = _request(PROJECT, 1, ALICE, 1, 1);
        _reserve(FIRST, request);
        guard.setProjectPaused(PROJECT, true);
        vm.prank(ALICE);
        require(!guard.willPay(_context(FIRST, request)));
        _expectDecision(_request(PROJECT, 1, BOB, 1, 1), QuotaGuard.Decision.ProjectPaused);
        guard.setProjectPaused(PROJECT, false);
        _expectDecision(_request(PROJECT, 1, BOB, 1, 1), QuotaGuard.Decision.ProjectLifetimeQuota);
        guard.setGlobalPaused(true);
        vm.prank(ALICE);
        require(!guard.willPay(_context(FIRST, request)));
        _expectDecision(_request(PROJECT, 1, BOB, 1, 1), QuotaGuard.Decision.GlobalPaused);
        guard.setGlobalPaused(false);
        _publish(OTHER_PROJECT, _policy(1), false);
        guard.setGlobalLifetimeBudget(EXPOSURE);
        _expectDecision(_request(OTHER_PROJECT, 1, BOB, 1, 1), QuotaGuard.Decision.GlobalLifetimeBudget);
    }

    function testApprovedRevertRetainsReservationAndCounterUsesOriginalCaller() public {
        QuotaGuard.ReservationRequest memory request = _request(PROJECT, 1, ALICE, 1, 0);
        _reserve(FIRST, request);
        vm.prank(ALICE);
        require(guard.willPay(_context(FIRST, request)));

        vm.expectRevert(PositiveCounter.PositiveValueRequired.selector);
        vm.prank(ALICE);
        counter.setPositive(0);
        require(guard.quota(PROJECT, ALICE).walletDailyUsed == 1);
        require(counter.values(ALICE) == 0);

        QuotaGuard.ReservationRequest memory control = _request(PROJECT, 1, BOB, 1, 9);
        _reserve(SECOND, control);
        vm.prank(BOB);
        require(guard.willPay(_context(SECOND, control)));
        vm.prank(BOB);
        counter.setPositive(9);
        require(counter.values(BOB) == 9 && counter.values(address(guard)) == 0);
    }

    function testOpenPolicyIsExplicitAndProjectPauseRequiresOwner() public {
        QuotaGuard.Policy memory policy = _policy(2);
        policy.allowAnyWallet = true;
        _publish(PROJECT, policy, true);
        _reserve(FIRST, _request(PROJECT, 2, CAROL, 0, 1));
        vm.expectRevert(QuotaGuard.OnlyOwner.selector);
        vm.prank(CAROL);
        guard.setProjectPaused(PROJECT, true);
    }

    function _verifyCompetingRequests(address first, address second) private {
        QuotaGuard.Policy memory policy = _policy(2);
        policy.projectDaily = 1;
        _publish(PROJECT, policy, false);

        QuotaGuard.ReservationRequest memory candidateA = _request(PROJECT, 2, first, 0, 1);
        QuotaGuard.ReservationRequest memory candidateB = _request(PROJECT, 2, second, 0, 1);
        _expectDecision(candidateA, QuotaGuard.Decision.Allowed);
        _expectDecision(candidateB, QuotaGuard.Decision.Allowed);
        _reserve(FIRST, candidateA);
        vm.expectRevert(
            abi.encodeWithSelector(QuotaGuard.ReservationDenied.selector, QuotaGuard.Decision.ProjectDailyQuota)
        );
        _reserve(SECOND, candidateB);
        require(guard.quota(PROJECT, second).projectDailyUsed == 1);
        require(guard.quota(PROJECT, second).walletDailyUsed == 0);
    }

    function _policy(uint64 version) private pure returns (QuotaGuard.Policy memory) {
        return QuotaGuard.Policy(version, true, false, 1, 2, 3, 5, 3 * EXPOSURE, 5 * EXPOSURE, 100_000, 2);
    }

    function _publish(bytes32 project, QuotaGuard.Policy memory policy, bool emptyWallets) private {
        address[] memory wallets = new address[](emptyWallets ? 0 : 2);
        if (!emptyWallets) {
            wallets[0] = ALICE;
            wallets[1] = BOB;
        }
        QuotaGuard.Rule[] memory rules = new QuotaGuard.Rule[](1);
        rules[0] = QuotaGuard.Rule(address(counter), PositiveCounter.setPositive.selector);
        guard.publishPolicy(project, policy, wallets, rules);
    }

    function _request(bytes32 project, uint64 version, address sender, uint64 nonce, uint256 input)
        private
        view
        returns (QuotaGuard.ReservationRequest memory)
    {
        return QuotaGuard.ReservationRequest(
            project,
            version,
            sender,
            nonce,
            address(counter),
            0,
            abi.encodeCall(counter.setPositive, (input)),
            50_000,
            2,
            1,
            uint64(block.timestamp + 120)
        );
    }

    function _context(bytes32 id, QuotaGuard.ReservationRequest memory request)
        private
        view
        returns (PaymentContext memory)
    {
        Call[] memory calls = new Call[](1);
        calls[0] = Call(request.target, request.value, request.data);
        return PaymentContext(
            block.chainid,
            request.sender,
            request.nonce,
            request.gasLimit,
            request.maxFeePerGas,
            request.maxPriorityFeePerGas,
            calls,
            abi.encode(id)
        );
    }

    function _expectDecision(QuotaGuard.ReservationRequest memory request, QuotaGuard.Decision expected) private view {
        (QuotaGuard.Decision actual,) = guard.preview(request);
        require(actual == expected);
    }

    function _reserve(bytes32 id, QuotaGuard.ReservationRequest memory request) private {
        vm.prank(ISSUER);
        guard.reserve(id, request);
    }
}
