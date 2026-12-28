"""Fixed standard-library discovery. FD 3 is the only result channel."""
import json
import os
import signal
import unittest


class Result(unittest.TestResult):
    def __init__(self):
        super().__init__()
        self.active = None
        self.outcome = None
        self.passed = self.failed = 0
        self.invalid = False

    def startTest(self, test):
        super().startTest(test)
        if self.active is not None:
            self.invalid = True
        self.active, self.outcome = test, None

    def stopTest(self, test):
        if test is not self.active or self.outcome is None:
            self.invalid = True
        elif self.outcome == 'pass':
            self.passed += 1
        else:
            self.failed += 1
        self.active, self.outcome = None, None
        super().stopTest(test)

    def addSuccess(self, test):
        if test is not self.active or self.outcome is not None:
            self.invalid = True
        self.outcome = 'pass'

    def addError(self, test, err):
        if test is not self.active or self.outcome == 'pass':
            # Class/module fixture errors do not correspond to a started test.
            self.invalid = True
        self.outcome = 'fail'

    addFailure = addError

    def addSubTest(self, test, subtest, err):
        if test is not self.active:
            self.invalid = True
        if err is not None:
            self.addError(test, err)

    def addSkip(self, test, reason):
        self.invalid = True

    addExpectedFailure = addSkip

    def addUnexpectedSuccess(self, test):
        self.invalid = True


def discover():
    loader = unittest.TestLoader()
    suite = loader.discover('.')
    total = suite.countTestCases()
    if loader.errors or total < 1:
        return None
    result = Result()
    suite.run(result)
    if (result.invalid or result.active is not None or
            result.testsRun != total or result.passed + result.failed != total):
        return None
    return dict(version=1, total=total, passed=result.passed, failed=result.failed)


def main():
    os.set_inheritable(3, False)
    try:
        counts = discover()
    except KeyboardInterrupt:
        signal.signal(signal.SIGINT, signal.SIG_DFL)
        os.kill(os.getpid(), signal.SIGINT)
        raise
    except BaseException:
        counts = None
    record = counts if counts is not None else dict(version=1, invalid=True)
    os.write(3, (json.dumps(record, separators=(',', ':')) + '\n').encode('ascii'))
    return 2 if counts is None else int(counts['failed'] > 0)


if __name__ == '__main__':
    raise SystemExit(main())
