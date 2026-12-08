// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Call, PaymentContext, ISponsor} from "./ISponsor.sol";

contract QuotaGuard is ISponsor {
    enum Decision {
        Allowed,
        GlobalPaused,
        ProjectPaused,
        UnknownProject,
        PolicyDisabled,
        PolicyVersionMismatch,
        WalletIneligible,
        UnsupportedTarget,
        UnsupportedFunction,
        ValueNotAllowed,
        InvalidGas,
        InvalidFees,
        InvalidExpiry,
        SenderNonceReserved,
        WalletDailyQuota,
        WalletWeeklyQuota,
        ProjectDailyQuota,
        ProjectWeeklyQuota,
        ProjectLifetimeQuota,
        ProjectDailyBudget,
        ProjectWeeklyBudget,
        GlobalDailyBudget,
        GlobalWeeklyBudget,
        GlobalLifetimeBudget
    }

    struct Policy {
        uint64 version;
        bool enabled;
        bool allowAnyWallet;
        uint64 walletDaily;
        uint64 walletWeekly;
        uint64 projectDaily;
        uint64 projectWeekly;
        uint256 dailyBudgetWei;
        uint256 weeklyBudgetWei;
        uint64 maxGas;
        uint64 maxFeePerGasWei;
    }

    struct Rule {
        address target;
        bytes4 selector;
    }

    struct ReservationRequest {
        bytes32 projectId;
        uint64 version;
        address sender;
        uint64 nonce;
        address target;
        uint256 value;
        bytes data;
        uint64 gasLimit;
        uint64 maxFeePerGas;
        uint64 maxPriorityFeePerGas;
        uint64 expiresAt;
    }

    struct Reservation {
        bytes32 projectId;
        uint64 version;
        address sender;
        uint64 nonce;
        address target;
        uint256 value;
        bytes32 dataHash;
        uint64 gasLimit;
        uint64 maxFeePerGas;
        uint64 maxPriorityFeePerGas;
        uint64 expiresAt;
    }

    struct QuotaSnapshot {
        bool globalPaused;
        bool projectPaused;
        uint64 day;
        uint64 week;
        uint64 walletDailyUsed;
        uint64 walletWeeklyUsed;
        uint64 projectDailyUsed;
        uint64 projectWeeklyUsed;
        uint64 projectLifetimeUsed;
        uint256 projectDailyReservedWei;
        uint256 projectWeeklyReservedWei;
        uint256 globalDailyReservedWei;
        uint256 globalWeeklyReservedWei;
        uint256 globalLifetimeReservedWei;
        uint64 projectLifetimeLimit;
        uint256 globalLifetimeBudgetWei;
        uint256 globalDailyBudgetWei;
        uint256 globalWeeklyBudgetWei;
    }

    struct Usage {
        uint64 count;
        uint256 reservedWei;
    }

    struct Project {
        Policy policy;
        bool paused;
        uint64 lifetimeLimit;
        uint64 lifetimeUsed;
        mapping(address => uint64) walletVersion;
        mapping(address => uint64) targetVersion;
        mapping(bytes32 => uint64) ruleVersion;
        mapping(uint64 => Usage) daily;
        mapping(uint64 => Usage) weekly;
        mapping(address => mapping(uint64 => uint64)) walletDaily;
        mapping(address => mapping(uint64 => uint64)) walletWeekly;
    }

    error OnlyOwner();
    error OnlyIssuer();
    error InvalidConfiguration();
    error InvalidPolicy();
    error InvalidReservationId();
    error ReservationAlreadyExists();
    error ReservationDenied(Decision decision);

    event PolicyPublished(bytes32 indexed projectId, uint64 indexed version, bool enabled);
    event ProjectPausedSet(bytes32 indexed projectId, bool paused);
    event GlobalPausedSet(bool paused);
    event ProjectLifetimeLimitSet(bytes32 indexed projectId, uint64 limit);
    event GlobalLifetimeBudgetSet(uint256 budgetWei);
    event ReservationCreated(
        bytes32 indexed id,
        bytes32 indexed projectId,
        address indexed sender,
        uint64 nonce,
        uint256 exposureWei,
        uint64 expiresAt
    );

    uint64 public constant MAX_RESERVATION_SECONDS = 300;

    address public immutable owner;
    address public immutable issuer;
    uint256 public immutable globalDailyBudgetWei;
    uint256 public immutable globalWeeklyBudgetWei;
    uint256 public globalLifetimeBudgetWei;
    uint256 public globalLifetimeReservedWei;
    bool public globalPaused;

    mapping(bytes32 => Project) private projects;
    mapping(bytes32 => Reservation) private reservations;
    mapping(address => mapping(uint64 => bytes32)) private nonceReservations;
    mapping(uint64 => uint256) private globalDaily;
    mapping(uint64 => uint256) private globalWeekly;

    constructor(address owner_, address issuer_, uint256 dailyBudgetWei, uint256 weeklyBudgetWei) {
        if (owner_ == address(0) || issuer_ == address(0) || dailyBudgetWei == 0 || weeklyBudgetWei < dailyBudgetWei) {
            revert InvalidConfiguration();
        }
        owner = owner_;
        issuer = issuer_;
        globalDailyBudgetWei = dailyBudgetWei;
        globalWeeklyBudgetWei = weeklyBudgetWei;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == type(ISponsor).interfaceId;
    }

    function publishPolicy(bytes32 projectId, Policy calldata next, address[] calldata wallets, Rule[] calldata rules)
        external
        onlyOwner
    {
        Project storage project = projects[projectId];
        if (
            projectId == bytes32(0) || next.version <= project.policy.version || next.walletDaily == 0
                || next.walletWeekly < next.walletDaily || next.projectDaily == 0
                || next.projectWeekly < next.projectDaily || next.dailyBudgetWei == 0
                || next.weeklyBudgetWei < next.dailyBudgetWei || next.maxGas < 21_000 || next.maxFeePerGasWei == 0
                || (next.enabled && (rules.length == 0 || (!next.allowAnyWallet && wallets.length == 0)))
        ) revert InvalidPolicy();

        project.policy = next;
        for (uint256 i; i < wallets.length; ++i) {
            address wallet = wallets[i];
            if (wallet == address(0)) revert InvalidPolicy();
            project.walletVersion[wallet] = next.version;
        }
        for (uint256 i; i < rules.length; ++i) {
            Rule calldata rule = rules[i];
            if (rule.target == address(0) || rule.target == address(this)) revert InvalidPolicy();
            project.targetVersion[rule.target] = next.version;
            project.ruleVersion[_ruleKey(rule.target, rule.selector)] = next.version;
        }
        emit PolicyPublished(projectId, next.version, next.enabled);
    }

    function setProjectPaused(bytes32 projectId, bool paused) external onlyOwner {
        projects[projectId].paused = paused;
        emit ProjectPausedSet(projectId, paused);
    }

    function setGlobalPaused(bool paused) external onlyOwner {
        globalPaused = paused;
        emit GlobalPausedSet(paused);
    }

    function setProjectLifetimeLimit(bytes32 projectId, uint64 limit) external onlyOwner {
        projects[projectId].lifetimeLimit = limit;
        emit ProjectLifetimeLimitSet(projectId, limit);
    }

    function setGlobalLifetimeBudget(uint256 budgetWei) external onlyOwner {
        globalLifetimeBudgetWei = budgetWei;
        emit GlobalLifetimeBudgetSet(budgetWei);
    }

    function policy(bytes32 projectId) external view returns (Policy memory) {
        return projects[projectId].policy;
    }

    function reservation(bytes32 id) external view returns (Reservation memory) {
        return reservations[id];
    }

    function quota(bytes32 projectId, address wallet) external view returns (QuotaSnapshot memory result) {
        Project storage project = projects[projectId];
        (uint64 day, uint64 week) = _windows();
        result.globalPaused = globalPaused;
        result.projectPaused = project.paused;
        result.day = day;
        result.week = week;
        result.walletDailyUsed = project.walletDaily[wallet][day];
        result.walletWeeklyUsed = project.walletWeekly[wallet][week];
        result.projectDailyUsed = project.daily[day].count;
        result.projectWeeklyUsed = project.weekly[week].count;
        result.projectLifetimeUsed = project.lifetimeUsed;
        result.projectDailyReservedWei = project.daily[day].reservedWei;
        result.projectWeeklyReservedWei = project.weekly[week].reservedWei;
        result.globalDailyReservedWei = globalDaily[day];
        result.globalWeeklyReservedWei = globalWeekly[week];
        result.globalLifetimeReservedWei = globalLifetimeReservedWei;
        result.projectLifetimeLimit = project.lifetimeLimit;
        result.globalLifetimeBudgetWei = globalLifetimeBudgetWei;
        result.globalDailyBudgetWei = globalDailyBudgetWei;
        result.globalWeeklyBudgetWei = globalWeeklyBudgetWei;
    }

    function preview(ReservationRequest calldata request)
        external
        view
        returns (Decision decision, uint256 exposureWei)
    {
        (uint64 day, uint64 week) = _windows();
        exposureWei = uint256(request.gasLimit) * request.maxFeePerGas;
        decision = _decision(projects[request.projectId], request, day, week, exposureWei);
    }

    function reserve(bytes32 id, ReservationRequest calldata request) external {
        if (msg.sender != issuer) revert OnlyIssuer();
        if (id == bytes32(0)) revert InvalidReservationId();
        if (reservations[id].version != 0) revert ReservationAlreadyExists();

        Project storage project = projects[request.projectId];
        (uint64 day, uint64 week) = _windows();
        uint256 exposureWei = uint256(request.gasLimit) * request.maxFeePerGas;
        Decision decision = _decision(project, request, day, week, exposureWei);
        if (decision != Decision.Allowed) revert ReservationDenied(decision);

        project.walletDaily[request.sender][day]++;
        project.walletWeekly[request.sender][week]++;
        project.daily[day].count++;
        project.weekly[week].count++;
        project.lifetimeUsed++;
        project.daily[day].reservedWei += exposureWei;
        project.weekly[week].reservedWei += exposureWei;
        globalDaily[day] += exposureWei;
        globalWeekly[week] += exposureWei;
        globalLifetimeReservedWei += exposureWei;

        reservations[id] = Reservation({
            projectId: request.projectId,
            version: request.version,
            sender: request.sender,
            nonce: request.nonce,
            target: request.target,
            value: request.value,
            dataHash: keccak256(request.data),
            gasLimit: request.gasLimit,
            maxFeePerGas: request.maxFeePerGas,
            maxPriorityFeePerGas: request.maxPriorityFeePerGas,
            expiresAt: request.expiresAt
        });
        nonceReservations[request.sender][request.nonce] = id;
        emit ReservationCreated(id, request.projectId, request.sender, request.nonce, exposureWei, request.expiresAt);
    }

    /// @dev Native authorization and ordinary calls use the same read-only decision.
    function willPay(PaymentContext calldata ctx) external view returns (bool) {
        if (
            globalPaused || ctx.chainId != block.chainid || ctx.sender != msg.sender || ctx.calls.length != 1
                || ctx.payerData.length != 32
        ) return false;

        bytes32 id = abi.decode(ctx.payerData, (bytes32));
        Reservation storage issued = reservations[id];
        Project storage project = projects[issued.projectId];
        if (
            !_live(issued) || project.paused || !project.policy.enabled
                || nonceReservations[ctx.sender][ctx.nonce] != id
        ) return false;

        Call calldata call = ctx.calls[0];
        return issued.sender == ctx.sender && issued.nonce == ctx.nonce && issued.gasLimit == ctx.gasLimit
            && issued.maxFeePerGas == ctx.maxFeePerGas && issued.maxPriorityFeePerGas == ctx.maxPriorityFeePerGas
            && issued.target == call.to && issued.value == call.value && issued.dataHash == keccak256(call.data);
    }

    function _decision(
        Project storage project,
        ReservationRequest calldata request,
        uint64 day,
        uint64 week,
        uint256 exposureWei
    ) private view returns (Decision) {
        Decision eligibility = _eligible(project, request, day);
        if (eligibility != Decision.Allowed) return eligibility;

        Policy storage current = project.policy;
        if (project.walletDaily[request.sender][day] >= current.walletDaily) return Decision.WalletDailyQuota;
        if (project.walletWeekly[request.sender][week] >= current.walletWeekly) return Decision.WalletWeeklyQuota;
        if (project.daily[day].count >= current.projectDaily) return Decision.ProjectDailyQuota;
        if (project.weekly[week].count >= current.projectWeekly) return Decision.ProjectWeeklyQuota;
        if (project.lifetimeLimit != 0 && project.lifetimeUsed >= project.lifetimeLimit) {
            return Decision.ProjectLifetimeQuota;
        }
        if (_exceeds(project.daily[day].reservedWei, exposureWei, current.dailyBudgetWei)) {
            return Decision.ProjectDailyBudget;
        }
        if (_exceeds(project.weekly[week].reservedWei, exposureWei, current.weeklyBudgetWei)) {
            return Decision.ProjectWeeklyBudget;
        }
        if (_exceeds(globalDaily[day], exposureWei, globalDailyBudgetWei)) return Decision.GlobalDailyBudget;
        if (_exceeds(globalWeekly[week], exposureWei, globalWeeklyBudgetWei)) return Decision.GlobalWeeklyBudget;
        if (globalLifetimeBudgetWei != 0 && _exceeds(globalLifetimeReservedWei, exposureWei, globalLifetimeBudgetWei)) {
            return Decision.GlobalLifetimeBudget;
        }
        return Decision.Allowed;
    }

    function _eligible(Project storage project, ReservationRequest calldata request, uint64 day)
        private
        view
        returns (Decision)
    {
        Policy storage current = project.policy;
        if (globalPaused) return Decision.GlobalPaused;
        if (project.paused) return Decision.ProjectPaused;
        if (current.version == 0) return Decision.UnknownProject;
        if (!current.enabled) return Decision.PolicyDisabled;
        if (request.version != current.version) return Decision.PolicyVersionMismatch;
        if (
            request.sender == address(0)
                || (!current.allowAnyWallet && project.walletVersion[request.sender] != current.version)
        ) return Decision.WalletIneligible;
        if (project.targetVersion[request.target] != current.version) return Decision.UnsupportedTarget;
        if (
            request.data.length < 4
                || project.ruleVersion[_ruleKey(request.target, bytes4(request.data[:4]))] != current.version
        ) return Decision.UnsupportedFunction;
        if (request.value != 0) return Decision.ValueNotAllowed;
        if (request.gasLimit < 21_000 || request.gasLimit > current.maxGas) return Decision.InvalidGas;
        if (
            request.maxFeePerGas == 0 || request.maxFeePerGas > current.maxFeePerGasWei
                || request.maxPriorityFeePerGas > request.maxFeePerGas
        ) return Decision.InvalidFees;
        if (
            request.expiresAt <= block.timestamp || request.expiresAt > block.timestamp + MAX_RESERVATION_SECONDS
                || request.expiresAt > (uint256(day) + 1) * 1 days
        ) return Decision.InvalidExpiry;
        if (_live(reservations[nonceReservations[request.sender][request.nonce]])) return Decision.SenderNonceReserved;
        return Decision.Allowed;
    }

    function _live(Reservation storage issued) private view returns (bool) {
        return issued.version != 0 && block.timestamp < issued.expiresAt
            && projects[issued.projectId].policy.version == issued.version;
    }

    function _ruleKey(address target, bytes4 selector) private pure returns (bytes32) {
        return keccak256(abi.encodePacked(target, selector));
    }

    function _windows() private view returns (uint64 day, uint64 week) {
        day = uint64(block.timestamp / 1 days);
        // January 1, 1970 was a Thursday, so offset the epoch to Monday.
        week = uint64((block.timestamp + 3 days) / 7 days);
    }

    function _exceeds(uint256 spent, uint256 exposure, uint256 limit) private pure returns (bool) {
        return spent > limit || exposure > limit - spent;
    }
}
